"""Authenticated, transactional single-wafer predictions."""

import json
from datetime import datetime, timezone
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ml.inference import InputValidationError

from .auth import get_current_user
from .db import owner_transaction
from .errors import ApiError, ErrorResponse
from .ingestion import flush_wafers, get_or_create_job, payload_digest, request_key, source_record_key
from .models import Prediction, User, Wafer
from .prediction_schemas import (
    INTERPRETATION, InferenceResult, PredictionRequest, PredictionResponse,
)

router = APIRouter(
    prefix="/api/v1/predictions", tags=["predictions"],
    responses={code: {"model": ErrorResponse} for code in (401, 409, 422, 500, 503)},
)


async def require_unique_json_keys(request: Request):
    # FastAPI's parsed dictionary has already lost duplicate JSON member names.
    def check_pairs(pairs):
        obj = dict(pairs)
        if len(obj) != len(pairs):
            raise ApiError(422, "validation_error", "Duplicate JSON member")
        return obj

    if raw := await request.body():
        try:
            json.loads(raw, object_pairs_hook=check_pairs)
        except ValueError:
            raise ApiError(422, "validation_error", "Invalid JSON body") from None


def stored_result(session: Session, owner_id: UUID, job_id: UUID) -> PredictionResponse:
    wafer, prediction = session.execute(
        select(Wafer, Prediction).join(Prediction, Prediction.wafer_id == Wafer.id)
        .where(Wafer.owner_id == owner_id, Prediction.owner_id == owner_id, Wafer.job_id == job_id)
    ).one()
    return PredictionResponse(
        job_id=job_id, wafer_id=wafer.id, prediction_id=prediction.id,
        model_version=prediction.model_version, record_count=1, output_scale="dataset_units",
        interpretation=INTERPRETATION,
        records=[{
            "row_index": 0, "equipment": wafer.equipment, "warnings": prediction.warnings,
            "predictions": {
                "mean_thickness": prediction.mean_thickness,
                "mean_resistance": prediction.mean_resistance,
            },
        }],
    )


@router.post(
    "", status_code=201, dependencies=[Depends(require_unique_json_keys)],
    responses={200: {"model": PredictionResponse, "description": "Keyed replay"}},
)
def predict(
    body: PredictionRequest, request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    idempotency_key: Annotated[str | None, Header(min_length=1, max_length=255)] = None,
) -> PredictionResponse:
    key = request_key(idempotency_key)
    metadata = body.source_metadata
    try:
        source_key = source_record_key(namespace=metadata.namespace, wafer_id=metadata.source_wafer_id)
    except ValueError:
        raise ApiError(422, "validation_error", "Invalid source wafer identity") from None
    digest = payload_digest(body.model_dump(mode="json"))
    with owner_transaction(request.app.state.sessions, user.id) as session:
        job, created = get_or_create_job(
            session, owner_id=user.id, source_type="manual", idempotency_key=key, payload_sha256=digest,
        )
        if not created:
            response.status_code = 200
            return stored_result(session, user.id, job.id)

        job.started_at = datetime.now(timezone.utc)
        wafer = Wafer(
            owner_id=user.id, job_id=job.id, source_record_key=source_key,
            apc_inputs=body.inputs.model_dump(exclude={"equipment"}), equipment=body.inputs.equipment,
            **metadata.model_dump(exclude={"namespace"}),
        )
        session.add(wafer)
        flush_wafers(session)

        # FastAPI runs this synchronous transaction and bounded inference in a worker thread.
        try:
            raw_result = request.app.state.runtime.predict_one_sync(body.inputs.model_dump())
        except InputValidationError:
            raise ApiError(422, "validation_error", "Invalid model inputs", details={"row_index": 0}) from None
        result = InferenceResult.model_validate(raw_result)
        record = result.records[0]
        prediction = Prediction(
            owner_id=user.id, wafer_id=wafer.id, model_version=result.model_version,
            warnings=record.warnings.model_dump(), **record.predictions.model_dump(),
        )
        session.add(prediction)
        job.status = "succeeded"
        job.record_count = job.succeeded_count = 1
        job.finished_at = datetime.now(timezone.utc)
        session.flush()
        return PredictionResponse(
            job_id=job.id, wafer_id=wafer.id, prediction_id=prediction.id, **result.model_dump(),
        )
