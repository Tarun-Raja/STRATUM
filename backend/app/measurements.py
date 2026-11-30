"""Physical metrology request, persistence and comparison contracts."""

import re
from datetime import datetime, timezone
from math import isfinite
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import (
    AwareDatetime, BaseModel, Field, FiniteFloat, StringConstraints, field_validator, model_validator,
)
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .errors import ApiError
from .ingestion import get_or_create_job, payload_digest
from .models import Measurement, Prediction, Wafer
from .prediction_schemas import Sensor, StrictObject

HISTORICAL_REFERENCE = "apc_spc_AlCu_inputs_outputs.csv"
SourceIdentifier = Annotated[str, StringConstraints(
    strict=True, min_length=1, max_length=128, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$",
)]
MeasuredValue = Annotated[Sensor, Field(gt=0)]
EVENT_TIME = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}"
    r"(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})"
)


class MeasurementProvenance(StrictObject):
    measured_at: AwareDatetime | None = None

    @field_validator("measured_at", mode="before")
    @classmethod
    def validate_timestamp(cls, value):
        if value is not None and (not isinstance(value, str) or not EVENT_TIME.fullmatch(value)):
            raise ValueError("Use an ISO timestamp with seconds and an explicit timezone")
        return value

    @field_validator("measured_at")
    @classmethod
    def normalize_timestamp(cls, value: AwareDatetime | None) -> AwareDatetime | None:
        if value is None:
            return None
        try:
            return value.astimezone(timezone.utc)
        except OverflowError:
            raise ValueError("Measurement timestamp is outside the supported UTC range") from None


class ManualProvenance(MeasurementProvenance):
    source_type: Literal["manual"]
    source_reference: SourceIdentifier
    source_wafer_id: SourceIdentifier | None = None


class HistoricalProvenance(MeasurementProvenance):
    source_type: Literal["infineon_alcu"]
    source_reference: Literal[HISTORICAL_REFERENCE]
    source_wafer_id: SourceIdentifier


Provenance = Annotated[ManualProvenance | HistoricalProvenance, Field(discriminator="source_type")]


class MeasurementRequest(StrictObject):
    measured_mean_thickness: MeasuredValue | None = None
    measured_mean_resistance: MeasuredValue | None = None
    provenance: Provenance

    @model_validator(mode="after")
    def require_measured_property(self) -> Self:
        if self.measured_mean_thickness is None and self.measured_mean_resistance is None:
            raise ValueError("At least one measured property is required")
        return self


class MeasurementResponse(BaseModel):
    id: UUID
    wafer_id: UUID
    job_id: UUID
    measured_mean_thickness: MeasuredValue | None
    measured_mean_resistance: MeasuredValue | None
    provenance: Provenance
    received_at: datetime
    output_scale: Literal["dataset_units"] = "dataset_units"


class TargetComparison(BaseModel):
    predicted_value: FiniteFloat
    measured_value: FiniteFloat
    signed_residual: FiniteFloat
    absolute_error: FiniteFloat
    absolute_percentage_error: FiniteFloat | None


class MeasurementComparison(BaseModel):
    wafer_id: UUID
    measurement_id: UUID
    prediction_id: UUID | None
    model_version: str | None
    prediction_association: Literal["latest_persisted_prediction"] = "latest_persisted_prediction"
    mean_thickness: TargetComparison | None
    mean_resistance: TargetComparison | None


def target_comparison(measured: float | None, predicted: float) -> TargetComparison | None:
    if measured is None or not isfinite(measured) or measured <= 0:
        return None
    # Both values are positive finite doubles, so their difference is finite.
    residual = measured - predicted
    absolute_error = abs(residual)
    ape = absolute_error / abs(measured) * 100
    return TargetComparison(
        measured_value=measured, predicted_value=predicted, signed_residual=residual,
        absolute_error=absolute_error, absolute_percentage_error=ape if isfinite(ape) else None,
    )


def compare_measurement(row: Measurement, prediction: Prediction | None) -> MeasurementComparison:
    return MeasurementComparison(
        wafer_id=row.wafer_id, measurement_id=row.id,
        prediction_id=prediction.id if prediction is not None else None,
        model_version=prediction.model_version if prediction is not None else None,
        mean_thickness=target_comparison(row.mean_thickness, prediction.mean_thickness) if prediction else None,
        mean_resistance=target_comparison(row.mean_resistance, prediction.mean_resistance) if prediction else None,
    )


def store_measurement(
    session: Session, wafer: Wafer, body: MeasurementRequest, key: str,
) -> tuple[MeasurementResponse, bool]:
    payload = body.model_dump(mode="json")
    digest = payload_digest({"wafer_id": str(wafer.id), "measurement": payload})
    job, created = get_or_create_job(
        session, owner_id=wafer.owner_id, source_type="measurement", idempotency_key=key, payload_sha256=digest,
    )
    if created:
        provenance = body.provenance
        if isinstance(provenance, HistoricalProvenance) and provenance.source_wafer_id != wafer.source_wafer_id:
            raise ApiError(422, "measurement_source_mismatch", "Historical source wafer identity does not match")

        row = Measurement(
            owner_id=wafer.owner_id, wafer_id=wafer.id, job_id=job.id, provenance=payload["provenance"],
            mean_thickness=body.measured_mean_thickness, mean_resistance=body.measured_mean_resistance,
        )
        session.add(row)
        now = datetime.now(timezone.utc)
        job.started_at = job.finished_at = now
        job.status = "succeeded"
        job.record_count = job.succeeded_count = 1
        try:
            session.flush()
        except IntegrityError as error:
            constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", None)
            if constraint == "uq_measurements_wafer":
                raise ApiError(409, "measurement_conflict", "Wafer already has a measurement") from None
            raise
    else:
        row = session.scalars(select(Measurement).where(
            Measurement.owner_id == wafer.owner_id, Measurement.wafer_id == wafer.id, Measurement.job_id == job.id,
        )).one()

    return MeasurementResponse(
        id=row.id, wafer_id=row.wafer_id, job_id=row.job_id, received_at=row.received_at,
        measured_mean_thickness=row.mean_thickness, measured_mean_resistance=row.mean_resistance,
        provenance=row.provenance,
    ), created
