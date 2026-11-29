"""Authenticated upload, job lookup and portable input contract."""

import hashlib
import re
from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

import pandas as pd
from anyio import to_thread
from fastapi import APIRouter, Depends, Header, Query, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select

from ml.inference import InputValidationError

from .auth import get_current_user
from .csv_input import ISSUE_MESSAGES, MEASURED, METADATA, CsvFormat, parse_csv
from .db import owner_transaction
from .errors import ApiError, ErrorResponse
from .ingestion import flush_wafers, get_or_create_job, payload_digest, request_key
from .models import IngestionJob, Prediction, User, Wafer
from .prediction_schemas import (
    INTERPRETATION, MODEL_COLUMNS, PORTABLE_SCHEMA, BatchInferenceResult, BatchRecord, Text,
)
from .upload import read_csv_upload

CurrentUser = Annotated[User, Depends(get_current_user)]
router = APIRouter(prefix="/api/v1", tags=["ingestion"], responses={
    code: {"model": ErrorResponse} for code in (401, 422, 500, 503)
})


class SavedRecord(BatchRecord):
    source_row: int
    wafer_id: UUID
    prediction_id: UUID


class BatchResponse(BatchInferenceResult):
    job_id: UUID
    status: Literal["succeeded"]
    succeeded_count: int
    failed_count: int
    records: list[SavedRecord]


class JobIssue(BaseModel):
    row: int | None
    column: str | None
    code: str
    message: str


class JobErrors(BaseModel):
    errors: Annotated[list[JobIssue], Field(max_length=50)]
    truncated: bool


class JobView(BaseModel):
    id: UUID
    source_type: str
    status: str
    record_count: int
    succeeded_count: int
    failed_count: int
    error_summary: JobErrors | None

    @field_validator("error_summary", mode="before")
    @classmethod
    def public_errors(cls, summary):
        if summary is None:
            return None
        entries = summary.get("errors") if isinstance(summary, dict) else None
        if not isinstance(entries, list):
            entries = [{}]
        errors = []
        columns = set(MODEL_COLUMNS) | METADATA | MEASURED
        for entry in entries[:50]:
            entry = entry if isinstance(entry, dict) else {}
            code, row, column = (entry.get(key) for key in ("code", "row", "column"))
            if not isinstance(code, str) or code not in ISSUE_MESSAGES:
                code = "job_error"
            if not isinstance(column, str) or (column not in columns and not re.fullmatch(r"column_[0-9]{1,8}", column)):
                column = None
            errors.append(JobIssue(row=row if type(row) is int and row > 0 else None, column=column,
                                   code=code, message=ISSUE_MESSAGES[code]))
        truncated = len(entries) > 50 or (isinstance(summary, dict) and summary.get("truncated") is True)
        return JobErrors(errors=errors, truncated=truncated)


def batch_result(session, job):
    pairs = session.execute(
        select(Wafer, Prediction).join(Prediction, Prediction.wafer_id == Wafer.id)
        .where(Wafer.owner_id == job.owner_id, Prediction.owner_id == job.owner_id, Wafer.job_id == job.id)
        .order_by(Wafer.source_row)
    ).all()
    if len(pairs) != job.record_count:
        raise RuntimeError("Incomplete persisted batch")
    records = [
        SavedRecord(
            row_index=wafer.source_row - 1, source_row=wafer.source_row, wafer_id=wafer.id,
            prediction_id=prediction.id, equipment=wafer.equipment, warnings=prediction.warnings,
            predictions={"mean_thickness": prediction.mean_thickness, "mean_resistance": prediction.mean_resistance},
        )
        for wafer, prediction in pairs
    ]
    return BatchResponse(
        job_id=job.id, status=job.status, model_version=pairs[0][1].model_version,
        record_count=job.record_count, succeeded_count=job.succeeded_count, failed_count=job.failed_count,
        interpretation=INTERPRETATION, output_scale="dataset_units", records=records,
    )


def ingest(state, owner_id, raw, csv_format, namespace, key):
    digest = hashlib.sha256(raw).hexdigest()
    payload = {"format": csv_format, "namespace": namespace, "source_sha256": digest}
    with owner_transaction(state.sessions, owner_id) as session:
        job, created = get_or_create_job(
            session, owner_id=owner_id, source_type="upload", idempotency_key=key,
            payload_sha256=payload_digest(payload), source_sha256=digest,
        )
        if not created:
            return batch_result(session, job), False
        job.started_at = datetime.now(timezone.utc)
        rows = parse_csv(raw, csv_format, namespace, digest, state.upload_max_rows)
        wafers = [
            Wafer(owner_id=owner_id, job_id=job.id, source_record_key=row.key, source_row=row.position,
                  equipment=row.equipment, apc_inputs=row.sensors, **row.metadata)
            for row in rows
        ]
        # Acquire unique source identities in a consistent order across competing files.
        session.add_all(sorted(wafers, key=lambda wafer: wafer.source_record_key))
        flush_wafers(session)
        frame = pd.DataFrame(
            [{**row.sensors, "equipment": row.equipment} for row in rows], columns=MODEL_COLUMNS,
        )
        try:
            result = BatchInferenceResult.model_validate(state.runtime.predict_batch_sync(frame))
        except InputValidationError:
            raise ApiError(422, "validation_error", "Batch rejected by model input validation") from None
        if result.record_count != len(rows) or len(result.records) != len(rows):
            raise RuntimeError("Invalid model output count")
        for wafer, record in zip(wafers, result.records, strict=True):
            if record.row_index != wafer.source_row - 1 or record.equipment != wafer.equipment:
                raise RuntimeError("Invalid model row association")
            session.add(Prediction(
                owner_id=owner_id, wafer_id=wafer.id, model_version=result.model_version,
                warnings=record.warnings.model_dump(), **record.predictions.model_dump(),
            ))
        job.status = "succeeded"
        job.record_count = job.succeeded_count = len(rows)
        job.finished_at = datetime.now(timezone.utc)
        session.flush()
        return batch_result(session, job), True


@router.post("/ingestion", status_code=201, responses={
    200: {"model": BatchResponse, "description": "Keyed replay"},
    409: {"model": ErrorResponse}, 413: {"model": ErrorResponse},
}, openapi_extra={"requestBody": {"required": True, "content": {"multipart/form-data": {"schema": {
    "type": "object", "required": ["file"], "properties": {"file": {"type": "string", "format": "binary"}},
}}}}})
async def upload(
    request: Request, response: Response, user: CurrentUser,
    csv_format: Annotated[CsvFormat, Query(alias="format")] = "prediction",
    namespace: Annotated[Text | None, Query(min_length=1, max_length=255)] = None,
    idempotency_key: Annotated[str | None, Header(min_length=1, max_length=255)] = None,
) -> BatchResponse:
    key = request_key(idempotency_key)
    namespace = namespace or ("infineon-alcu" if csv_format == "historical" else "csv")
    state = request.app.state
    raw = await read_csv_upload(request, state.upload_max_bytes)
    result, created = await to_thread.run_sync(ingest, state, user.id, raw, csv_format, namespace, key)
    response.status_code = 201 if created else 200
    return result


@router.get("/jobs/{id}", responses={404: {"model": ErrorResponse}})
def get_job(id: UUID, request: Request, user: CurrentUser) -> JobView:
    with owner_transaction(request.app.state.sessions, user.id) as session:
        job = session.scalar(select(IngestionJob).where(IngestionJob.id == id, IngestionJob.owner_id == user.id))
        if job is None:
            raise ApiError(404, "not_found", "Job not found")
        return JobView.model_validate(job, from_attributes=True)


@router.get("/models/schema")
def model_schema(user: CurrentUser) -> dict:
    return PORTABLE_SCHEMA


@router.get("/models/template", response_class=Response, responses={
    200: {"content": {"text/csv": {"schema": {"type": "string"}}}},
})
def model_template(user: CurrentUser):
    return Response(",".join(MODEL_COLUMNS) + "\r\n", media_type="text/csv", headers={
        "Content-Disposition": 'attachment; filename="stratum-inputs.csv"',
    })
