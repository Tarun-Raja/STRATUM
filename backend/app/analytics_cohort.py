"""Reusable owner-scoped wafer cohort and per-target analytical expressions."""

from datetime import datetime
from decimal import Decimal
from sys import float_info

from sqlalchemy import (
    Double, Numeric, Text, and_, case, cast, false, func, literal, select, true,
)
from sqlalchemy.dialects.postgresql import JSONB, JSONPATH

from .analytics_schemas import CohortFilters, QUALITY_FIELDS, TARGETS, WARNING_CODES
from .models import IngestionJob, Measurement, Prediction, QualityObservation, Wafer
from .wafers import PREDICTION_ORDER

INGESTION_SOURCES = ("manual", "upload", "replay")
MIN_NORMAL = Decimal("2.225073858507201383090233e-308")


def count_where(condition):
    return func.count().filter(condition)


def positive_finite(value):
    # PostgreSQL sorts NaN above infinity, so the upper bound excludes both.
    return case((and_(value > 0, value < literal(float("inf"), Double)), value))


def numeric(value):
    # PostgreSQL's direct float8-to-numeric cast rounds to 15 significant digits.
    # The caller sets extra_float_digits for a round-trip float8 text representation.
    # Scale subnormal doubles into the normal range before formatting to retain
    # relative precision even when their shortest representation has one digit.
    scaled = value * literal(2.0 ** 1022, Double)
    return case(
        (and_(value != 0, func.abs(value) < float_info.min), cast(cast(scaled, Text), Numeric) * MIN_NORMAL),
        else_=cast(cast(value, Text), Numeric),
    )


def wafer_cohort(owner_id, filters: CohortFilters):
    """One row per selected wafer, with nullable evidence and no APC payload."""
    latest = (
        select(Prediction.id.label("prediction_id"), Prediction.model_version, Prediction.warnings,
               *(getattr(Prediction, target).label(f"predicted_{target}") for target in TARGETS))
        .where(Prediction.wafer_id == Wafer.id, Prediction.owner_id == Wafer.owner_id)
        .order_by(*PREDICTION_ORDER).limit(1).correlate(Wafer).lateral()
    )
    clauses = [Wafer.owner_id == owner_id]
    for value, column in (
        (filters.equipment, Wafer.equipment),
        (filters.ingestion_source, IngestionJob.source_type),
        (filters.model_version, latest.c.model_version),
    ):
        if value is not None:
            clauses.append(column == value)
    # Keep legacy timestamps outside the API's local ISO calendar unavailable.
    supported_runstart = Wafer.runstart.between(datetime.min, datetime.max)
    if filters.runstart_from is not None or filters.runstart_before is not None:
        clauses.append(supported_runstart)
    if filters.runstart_from is not None:
        clauses.append(Wafer.runstart >= filters.runstart_from)
    if filters.runstart_before is not None:
        clauses.append(Wafer.runstart < filters.runstart_before)

    runstart = case((supported_runstart, Wafer.runstart))
    codes = latest.c.warnings["codes"]
    flag = latest.c.warnings["has_warning"]
    empty = codes == literal([], JSONB)
    warning_available = func.coalesce(and_(
        func.jsonb_typeof(flag) == "boolean",
        func.jsonb_typeof(codes) == "array",
        ~func.jsonb_path_exists(codes, cast(literal('$[*] ? (@.type() != "string" || @ == "")'), JSONPATH)),
        (flag == literal(True, JSONB)) == ~empty,
    ), false())

    return (
        select(
            Wafer.id.label("wafer_id"), Wafer.source_wafer_id, Wafer.equipment, runstart.label("runstart"),
            IngestionJob.source_type.label("ingestion_source"), latest.c.prediction_id, latest.c.model_version,
            Measurement.id.label("measurement_id"), QualityObservation.id.label("quality_observation_id"),
            *(getattr(QualityObservation, field) for field in (*QUALITY_FIELDS, "stable_state")),
            *(positive_finite(latest.c[f"predicted_{target}"]).label(f"predicted_{target}") for target in TARGETS),
            *(positive_finite(getattr(Measurement, target)).label(f"measured_{target}") for target in TARGETS),
            warning_available.label("warning_available"),
            case((warning_available, flag == literal(True, JSONB))).label("has_warning"),
            *(case((warning_available, codes.contains([code]))).label(code) for code in WARNING_CODES),
            case((warning_available, ~codes.contained_by(list(WARNING_CODES)))).label("other_warning_codes"),
        ).select_from(Wafer)
        .join(IngestionJob, and_(IngestionJob.id == Wafer.job_id, IngestionJob.owner_id == Wafer.owner_id))
        .outerjoin(latest, true())
        .outerjoin(Measurement, and_(Measurement.wafer_id == Wafer.id, Measurement.owner_id == Wafer.owner_id))
        .outerjoin(QualityObservation, and_(QualityObservation.wafer_id == Wafer.id,
                                           QualityObservation.owner_id == Wafer.owner_id))
        .where(*clauses).subquery()
    )


class TargetEvidence:
    def __init__(self, cohort, target: str):
        self.target = target
        self.predicted = cohort.c[f"predicted_{target}"]
        self.measured = cohort.c[f"measured_{target}"]
        self.error = self.predicted - self.measured
        self.paired = self.error.is_not(None)
        self.model_version = cohort.c.model_version

    def metric_columns(self):
        error = numeric(self.error)
        magnitude = func.abs(error)
        # Both inputs to a valid pair are finite and positive. NULLIF also guards the division.
        relative = magnitude / func.nullif(func.abs(numeric(self.measured)), 0)
        metrics = {
            "paired_count": func.count(self.error),
            "mape_count": func.count(relative),
            "paired_model_version_count": func.count(self.model_version.distinct()).filter(self.paired),
            "mae": func.avg(magnitude),
            "rmse": func.sqrt(func.avg(error * error)),
            "mape_percent": 100 * func.avg(relative),
            "bias": func.avg(error),
        }
        return [value.label(f"{self.target}_{name}") for name, value in metrics.items()]

    def trend_columns(self):
        values = {
            "predicted_count": func.count(self.predicted),
            "measured_count": func.count(self.measured),
            "predicted_mean": func.avg(numeric(self.predicted)),
            "measured_mean": func.avg(numeric(self.measured)),
            "paired_predicted_mean": func.avg(numeric(self.predicted)).filter(self.paired),
            "paired_measured_mean": func.avg(numeric(self.measured)).filter(self.paired),
        }
        return [value.label(f"{self.target}_{name}") for name, value in values.items()] + self.metric_columns()
