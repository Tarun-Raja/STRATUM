"""Authenticated reads of persisted wafer and metrology records."""

import re
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import (
    BaseModel, BeforeValidator, Field, FiniteFloat, JsonValue, NaiveDatetime, create_model,
)
from sqlalchemy import func, select, true
from sqlalchemy.dialects.postgresql import JSONB

from .auth import get_current_user
from .db import owner_transaction
from .errors import ApiError, ErrorResponse
from .explanations import ExplanationResponse, TopFeatureCount, explain_prediction
from .models import Measurement, Prediction, User, Wafer
from .prediction_schemas import APC_FEATURES, InputWarnings, Properties, Sensor, Text

CurrentUser = Annotated[User, Depends(get_current_user)]
router = APIRouter(prefix="/api/v1/wafers", tags=["wafers"], responses={
    code: {"model": ErrorResponse} for code in (401, 422, 500, 503)
})
PREDICTION_ORDER = (Prediction.created_at.desc(), Prediction.id.desc())


def require_local_timestamp(value: str) -> str:
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?", value):
        raise ValueError("Use a local ISO timestamp with seconds and no timezone")
    return value


LocalTimestamp = Annotated[NaiveDatetime, BeforeValidator(require_local_timestamp)]


class WaferMetadata(BaseModel):
    id: UUID
    source_record_key: str
    source_wafer_id: str | None
    source_row: int | None
    job_id: UUID
    lot: str | None
    bat_id: str | None
    equipment: str | None
    machine: str | None
    slot: str | None
    batchstart: NaiveDatetime | None
    batchend: NaiveDatetime | None
    runstart: NaiveDatetime | None
    runend: NaiveDatetime | None
    created_at: datetime


class WarningSummary(BaseModel):
    has_warning: bool | None
    codes: list[str] | None


class PredictionRecord(BaseModel):
    id: UUID
    model_version: str
    created_at: datetime
    predictions: Properties


class PredictionSummary(PredictionRecord):
    warnings: WarningSummary


class PredictionHistoryRecord(PredictionRecord):
    warnings: InputWarnings | dict[str, JsonValue] | list[JsonValue]


class WaferListItem(WaferMetadata):
    latest_prediction: PredictionSummary | None


class WaferPage(BaseModel):
    items: list[WaferListItem]
    total: int
    limit: int
    offset: int
    output_scale: Literal["dataset_units"] = "dataset_units"


StoredWaferInputs = create_model(
    "StoredWaferInputs",
    **{key: (Sensor | None, ...) for key in APC_FEATURES},
    equipment=(str | None, ...),
)


class MeasurementRecord(BaseModel):
    id: UUID
    job_id: UUID
    mean_thickness: FiniteFloat | None
    mean_resistance: FiniteFloat | None
    thickness_quality: str | None
    resistance_quality: str | None
    stable_state: str | None
    thickness_points: list[JsonValue] | None
    resistance_points: list[JsonValue] | None
    resistivity_points: list[JsonValue] | None
    received_at: datetime
    provenance: dict[str, JsonValue]


class WaferDetail(WaferMetadata):
    inputs: StoredWaferInputs
    prediction_history: list[PredictionHistoryRecord]
    measurements: list[MeasurementRecord]
    output_scale: Literal["dataset_units"] = "dataset_units"


@router.get("")
def list_wafers(
    request: Request, user: CurrentUser,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0, le=2147483647)] = 0,
    equipment: Annotated[Text | None, Query(min_length=1, max_length=255)] = None,
    job_id: Annotated[UUID | None, Query()] = None,
    runstart_from: Annotated[LocalTimestamp | None, Query(description="Inclusive local timestamp")] = None,
    runstart_before: Annotated[LocalTimestamp | None, Query(description="Exclusive local timestamp")] = None,
) -> WaferPage:
    if runstart_from is not None and runstart_before is not None and runstart_from >= runstart_before:
        raise ApiError(422, "validation_error", "Request validation failed", details=[
            {"location": ["query", "runstart_before"], "type": "invalid_date_range"},
        ])

    filters = [Wafer.owner_id == user.id]
    if equipment is not None:
        filters.append(Wafer.equipment == equipment)
    if job_id is not None:
        filters.append(Wafer.job_id == job_id)
    if runstart_from is not None:
        filters.append(Wafer.runstart >= runstart_from)
    if runstart_before is not None:
        filters.append(Wafer.runstart < runstart_before)

    # Keep the count and page in one snapshot, including when the offset is past the end.
    total = select(func.count().label("total")).select_from(Wafer).where(*filters).subquery()
    page = (
        select(*(getattr(Wafer, name) for name in WaferMetadata.model_fields)).where(*filters)
        .order_by(Wafer.created_at.desc(), Wafer.id.desc()).limit(limit).offset(offset).subquery()
    )
    latest = (
        select(
            Prediction.id.label("prediction_id"), Prediction.model_version,
            Prediction.created_at.label("prediction_created_at"), Prediction.mean_thickness,
            Prediction.mean_resistance,
            func.jsonb_extract_path(Prediction.warnings, "has_warning", type_=JSONB).label("has_warning"),
            func.jsonb_extract_path(Prediction.warnings, "codes", type_=JSONB).label("codes"),
        ).where(Prediction.owner_id == user.id, Prediction.wafer_id == page.c.id)
        .order_by(*PREDICTION_ORDER).limit(1).lateral()
    )
    query = (
        select(total.c.total, *page.c, *latest.c).select_from(total)
        .outerjoin(page, true()).outerjoin(latest, true())
        .order_by(page.c.created_at.desc(), page.c.id.desc())
    )
    with owner_transaction(request.app.state.sessions, user.id) as session:
        rows = session.execute(query).mappings().all()

    items = []
    for row in rows:
        if row.id is None:
            break
        prediction = None
        if row.prediction_id is not None:
            prediction = PredictionSummary(
                id=row.prediction_id, model_version=row.model_version, created_at=row.prediction_created_at,
                predictions=Properties(mean_thickness=row.mean_thickness, mean_resistance=row.mean_resistance),
                warnings=WarningSummary(has_warning=row.has_warning, codes=row.codes),
            )
        items.append(WaferListItem.model_validate({**row, "latest_prediction": prediction}))
    return WaferPage(items=items, total=rows[0].total, limit=limit, offset=offset)


@router.get("/{id}", responses={404: {"model": ErrorResponse}})
def get_wafer(id: UUID, request: Request, user: CurrentUser) -> WaferDetail:
    with owner_transaction(request.app.state.sessions, user.id) as session:
        wafer = session.scalar(select(Wafer).where(Wafer.id == id, Wafer.owner_id == user.id))
        if wafer is None:
            raise ApiError(404, "not_found", "Wafer not found")

        predictions = session.scalars(
            select(Prediction).where(Prediction.wafer_id == id, Prediction.owner_id == user.id)
            .order_by(*PREDICTION_ORDER)
        ).all()
        measurements = session.scalars(
            select(Measurement).where(Measurement.wafer_id == id, Measurement.owner_id == user.id)
            .order_by(Measurement.received_at.desc(), Measurement.id.desc())
        ).all()
        return WaferDetail(
            **WaferMetadata.model_validate(wafer, from_attributes=True).model_dump(),
            inputs=StoredWaferInputs(
                equipment=wafer.equipment, **{name: wafer.apc_inputs.get(name) for name in APC_FEATURES},
            ),
            prediction_history=[
                PredictionHistoryRecord(
                    id=prediction.id, model_version=prediction.model_version, created_at=prediction.created_at,
                    predictions=Properties(
                        mean_thickness=prediction.mean_thickness, mean_resistance=prediction.mean_resistance,
                    ),
                    warnings=prediction.warnings,
                )
                for prediction in predictions
            ],
            measurements=[MeasurementRecord.model_validate(row, from_attributes=True) for row in measurements],
        )


@router.get("/{id}/explanation", responses={code: {"model": ErrorResponse} for code in (404, 409)})
def get_wafer_explanation(id: UUID, request: Request, user: CurrentUser, top_n: TopFeatureCount = 10) -> ExplanationResponse:
    latest = (
        select(Prediction.id, Prediction.model_version, Prediction.mean_thickness, Prediction.mean_resistance)
        .where(Prediction.wafer_id == Wafer.id, Prediction.owner_id == user.id)
        .order_by(*PREDICTION_ORDER).limit(1).lateral()
    )
    query = (
        select(Wafer.apc_inputs, Wafer.equipment, *latest.c)
        .outerjoin(latest, true()).where(Wafer.id == id, Wafer.owner_id == user.id)
    )
    # Read both records in one snapshot, then release the connection before TreeSHAP.
    with owner_transaction(request.app.state.sessions, user.id) as session:
        snapshot = session.execute(query).one_or_none()
    if snapshot is None:
        raise ApiError(404, "not_found", "Wafer not found")
    if snapshot.id is None:
        raise ApiError(409, "prediction_unavailable", "Wafer has no stored prediction")

    # Like the prediction route, this synchronous handler runs in a FastAPI worker.
    return explain_prediction(
        request.app.state.runtime, id, snapshot.id, snapshot.model_version, top_n,
        snapshot.apc_inputs, snapshot.equipment, snapshot.mean_thickness, snapshot.mean_resistance,
    )
