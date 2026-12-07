"""Recorded quality and stability. No prediction or dataset access."""

import re
from datetime import datetime, timezone
from typing import Literal, Self
from uuid import UUID

from pydantic import model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .errors import ApiError
from .ingestion import get_or_create_job, payload_digest, source_record_key, upload_digest
from .measurements import HISTORICAL_REFERENCE, HistoricalProvenance, Provenance
from .models import IngestionJob, QualityObservation, Wafer
from .prediction_schemas import StrictObject

QualityLabel = Literal["good", "bad"]
HISTORICAL_NAMESPACE = "infineon-alcu"


class QualityRequest(StrictObject):
    quality_thickness: QualityLabel | None = None
    quality_resistance: QualityLabel | None = None
    quality_resistivity: QualityLabel | None = None
    quality_overall: QualityLabel | None = None
    stable_state: Literal["stable", "unstable"] | None = None
    provenance: Provenance

    @model_validator(mode="after")
    def validate_observation(self) -> Self:
        if all(value is None for value in (self.quality_thickness, self.quality_resistance,
                                           self.quality_resistivity, self.quality_overall, self.stable_state)):
            raise ValueError("At least one recorded quality or stability field is required")
        if isinstance(self.provenance, HistoricalProvenance):
            if not re.fullmatch(r"V[A-Z0-9]{9}", self.provenance.source_wafer_id):
                raise ValueError("Expected an original AlCu v2 wafer identifier")
            if self.provenance.measured_at is not None:
                raise ValueError("AlCu v2 provides no quality observation timestamp")
        elif self.provenance.source_reference == HISTORICAL_REFERENCE:
            raise ValueError("The historical source reference requires historical provenance")
        return self


class QualityResponse(QualityRequest):
    id: UUID
    wafer_id: UUID
    job_id: UUID
    received_at: datetime


def validate_source(session: Session, wafer: Wafer, provenance: Provenance) -> None:
    source_id = provenance.source_wafer_id
    if source_id is not None and source_id != wafer.source_wafer_id:
        raise ApiError(422, "quality_source_mismatch", "Source wafer identity does not match")
    if isinstance(provenance, HistoricalProvenance):
        job = session.scalar(select(IngestionJob).where(
            IngestionJob.id == wafer.job_id, IngestionJob.owner_id == wafer.owner_id,
        ))
        if (wafer.source_record_key != source_record_key(namespace=HISTORICAL_NAMESPACE, wafer_id=source_id)
                or job is None or job.source_type != "upload" or not job.source_sha256
                or job.payload_sha256 != upload_digest("historical", HISTORICAL_NAMESPACE, job.source_sha256)):
            raise ApiError(422, "quality_source_mismatch", "Expected a historical AlCu upload identity")


def store_quality_observation(
    session: Session, wafer: Wafer, body: QualityRequest, key: str,
) -> tuple[QualityResponse, bool]:
    """Attach inside the caller's owner transaction, or return its identical keyed receipt."""
    payload = body.model_dump(mode="json")
    job, created = get_or_create_job(
        session, owner_id=wafer.owner_id, source_type="quality", idempotency_key=key,
        payload_sha256=payload_digest({"wafer_id": str(wafer.id), "quality_observation": payload}),
    )
    if created:
        validate_source(session, wafer, body.provenance)
        row = QualityObservation(owner_id=wafer.owner_id, wafer_id=wafer.id, job_id=job.id, **payload)
        session.add(row)
        job.started_at = job.finished_at = datetime.now(timezone.utc)
        job.status = "succeeded"
        job.record_count = job.succeeded_count = 1
        try:
            session.flush()
        except IntegrityError as error:
            if getattr(getattr(error.orig, "diag", None), "constraint_name", None) == "uq_quality_wafer":
                raise ApiError(409, "quality_conflict", "Wafer already has a quality observation") from None
            raise
    else:
        row = session.scalars(select(QualityObservation).where(
            QualityObservation.owner_id == wafer.owner_id, QualityObservation.wafer_id == wafer.id,
            QualityObservation.job_id == job.id,
        )).one()
    return QualityResponse.model_validate(row, from_attributes=True), created
