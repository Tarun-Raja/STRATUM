"""Authenticated operational aggregations over a read-only owner snapshot."""

from decimal import Decimal
from math import isfinite
from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from sqlalchemy import and_, func, select, text, true
from sqlalchemy.orm import Session

from .analytics_cohort import INGESTION_SOURCES, TargetEvidence, count_where, wafer_cohort
from .analytics_schemas import (
    VERSION_LIMIT, QUALITY_FIELDS, TARGETS, WARNING_CODES,
    CohortFilters, CohortInfo, Coverage, EquipmentDrillDown, EquipmentFilters, EquipmentGroup,
    EquipmentInventory, EquipmentResponse, IngestionComposition, Investigation, InvestigationReference,
    InvestigationTarget, OverviewCoverage, OverviewResponse, PairedMetrics, PairedTargets, Proportion,
    QualityDistributions, QualityFilters, QualityLabels, QualityResponse, QualityStabilityCell,
    StabilityLabels, TrendBucket, Trends, TrendTarget, VersionComposition, VersionCount, WarningCodes, Warnings,
)
from .db import owner_transaction
from .errors import ErrorResponse
from .wafers import CurrentUser

router = APIRouter(prefix="/api/v1/analytics", tags=["operational analytics"], responses={
    code: {"model": ErrorResponse} for code in (401, 422, 500, 503)
})

QUALITY_STABILITY_STATES = (
    ("good", "stable"), ("good", "unstable"), ("good", "unavailable"),
    ("bad", "stable"), ("bad", "unstable"), ("bad", "unavailable"),
    ("unavailable", "stable"), ("unavailable", "unstable"), ("unavailable", "unavailable"),
)


def proportion(count: int, denominator: int) -> Proportion:
    return Proportion(count=count, denominator=denominator, proportion=count / denominator if denominator else None)


def coverage_columns(cohort):
    c = cohort.c
    thickness, resistance = (TargetEvidence(cohort, name) for name in TARGETS)
    return {
        "selected_prediction": c.prediction_id.is_not(None),
        "no_prediction": c.prediction_id.is_(None),
        "measurement_record": c.measurement_id.is_not(None),
        "any_pair": thickness.paired | resistance.paired,
        "quality_observation": c.quality_observation_id.is_not(None),
        "known_overall_quality": c.quality_overall.is_not(None),
        "known_stability": c.stable_state.is_not(None),
        "recorded_overall_bad": c.quality_overall == "bad",
        "any_warning": c.has_warning.is_(True),
        "thickness_measured": thickness.measured.is_not(None),
        "resistance_measured": resistance.measured.is_not(None),
        "both_measured": and_(thickness.measured.is_not(None), resistance.measured.is_not(None)),
        "thickness_paired": thickness.paired,
        "resistance_paired": resistance.paired,
        "no_measurement_record": c.measurement_id.is_(None),
        "no_valid_measurement": and_(thickness.measured.is_(None), resistance.measured.is_(None)),
        "no_quality_observation": c.quality_observation_id.is_(None),
    }


def coverage_result(schema, row):
    return schema(**{name: proportion(row[name], row.wafer_count) for name in schema.model_fields})


def ingestion_columns(cohort):
    return [count_where(cohort.c.ingestion_source == source).label(source) for source in INGESTION_SOURCES]


def ingestion_result(row) -> IngestionComposition:
    return IngestionComposition(
        manual=row.manual, upload=row.upload, replay=row.replay,
        other=row.wafer_count - row.manual - row.upload - row.replay,
    )


@router.get("/overview")
def overview(request: Request, response: Response, user: CurrentUser,
             filters: Annotated[CohortFilters, Query()]) -> OverviewResponse:
    cohort = wafer_cohort(user.id, filters)
    conditions = coverage_columns(cohort)
    query = select(
        func.count().label("wafer_count"),
        *(count_where(conditions[name]).label(name) for name in OverviewCoverage.model_fields),
        *ingestion_columns(cohort),
    ).select_from(cohort)
    with owner_transaction(request.app.state.sessions, user.id, read_only_snapshot=True) as session:
        row = session.execute(query).one()
    response.headers["Cache-Control"] = "no-store"
    return OverviewResponse(
        filters=filters, cohort=CohortInfo(wafer_count=row.wafer_count),
        coverage=coverage_result(OverviewCoverage, row._mapping),
        ingestion_sources=ingestion_result(row),
    )


def summary_columns(cohort):
    c = cohort.c
    columns = {
        **coverage_columns(cohort),
        "manufacturing_timestamp": c.runstart.is_not(None),
        "warning_available": c.warning_available,
        "no_warning": c.has_warning.is_(False),
        "other_warning_codes": c.other_warning_codes,
        **{code: c[code] for code in WARNING_CODES},
        **{f"{name}_{label}": c[name] == label for name in QUALITY_FIELDS for label in ("good", "bad")},
        "stable": c.stable_state == "stable",
        "unstable": c.stable_state == "unstable",
    }
    return [
        func.count().label("wafer_count"),
        *(count_where(condition).label(label) for label, condition in columns.items()),
        *(column for target in TARGETS for column in TargetEvidence(cohort, target).metric_columns()),
    ]


def summary_query(cohort):
    overall = func.coalesce(cohort.c.quality_overall, "unavailable")
    stable = func.coalesce(cohort.c.stable_state, "unavailable")
    return select(
        *summary_columns(cohort),
        *(count_where(and_(overall == label, stable == state)).label(f"cell_{label}_{state}")
          for label, state in QUALITY_STABILITY_STATES),
    ).select_from(cohort)


def quality_result(row) -> QualityDistributions:
    distributions = {}
    for field in QUALITY_FIELDS:
        good, bad = row[f"{field}_good"], row[f"{field}_bad"]
        known = good + bad
        distributions[field] = QualityLabels(
            good_count=good, bad_count=bad, unavailable_count=row.wafer_count - known,
            known=proportion(known, row.wafer_count), good_among_known=proportion(good, known),
            bad_among_known=proportion(bad, known),
        )
    return QualityDistributions(**distributions)


def stability_result(row) -> StabilityLabels:
    known = row.stable + row.unstable
    return StabilityLabels(
        stable_count=row.stable, unstable_count=row.unstable, unavailable_count=row.wafer_count - known,
        known=proportion(known, row.wafer_count), stable_among_known=proportion(row.stable, known),
        unstable_among_known=proportion(row.unstable, known),
    )


def warning_result(row) -> Warnings:
    available = row.warning_available
    return Warnings(
        selected_prediction_count=row.selected_prediction,
        available=proportion(available, row.selected_prediction),
        unavailable=proportion(row.selected_prediction - available, row.selected_prediction),
        any_warning=proportion(row.any_warning, available), no_warning=proportion(row.no_warning, available),
        codes=WarningCodes(**{code: proportion(row[code], available) for code in WARNING_CODES}),
        other_codes=proportion(row.other_warning_codes, available),
    )


def finite_number(value: Decimal | None) -> float | None:
    if value is None:
        return None
    result = float(value)
    return result if isfinite(result) and (result != 0 or value == 0) else None


def target_metrics(row, target: str) -> PairedMetrics:
    paired, mape, versions = (row[f"{target}_{name}"] for name in (
        "paired_count", "mape_count", "paired_model_version_count",
    ))
    return PairedMetrics(
        paired_count=paired, mape_count=mape, mape_excluded_count=paired - mape,
        paired_model_version_count=versions, mixed_versions=versions > 1,
        **{name: finite_number(row[f"{target}_{name}"]) for name in ("mae", "rmse", "mape_percent", "bias")},
    )


def version_composition(session: Session, cohort, prediction_count: int) -> VersionComposition:
    count = func.count().label("prediction_count")
    # The window count runs after GROUP BY and before LIMIT.
    versions = cohort.c.model_version.collate("C")
    rows = session.execute(
        select(versions.label("model_version"), count, func.count().over().label("total"))
        .where(cohort.c.prediction_id.is_not(None)).group_by(versions)
        .order_by(count.desc(), versions).limit(VERSION_LIMIT)
    ).all()
    total = rows[0].total if rows else 0
    return VersionComposition(
        prediction_count=prediction_count, distinct_version_count=total, mixed_versions=total > 1,
        versions=[VersionCount(model_version=row.model_version, prediction_count=row.prediction_count) for row in rows],
        omitted_version_count=total - len(rows), omitted_prediction_count=prediction_count - sum(
            row.prediction_count for row in rows),
    )


def trend_query(cohort, filters: QualityFilters):
    dated = select(
        func.date_trunc(filters.trend_interval, cohort.c.runstart).label("bucket_start"),
        cohort.c.prediction_id, cohort.c.model_version,
        *(cohort.c[f"{kind}_{target}"] for target in TARGETS for kind in ("predicted", "measured")),
    ).where(cohort.c.runstart.is_not(None)).cte("dated")
    bucket = dated.c.bucket_start
    recent = select(bucket, func.count().over().label("total")).group_by(bucket).order_by(
        bucket.desc(),
    ).limit(filters.trend_limit).subquery()
    return (
        select(
            bucket, recent.c.total, func.count().label("wafer_count"),
            func.count(dated.c.prediction_id).label("selected_prediction_count"),
            *(column for target in TARGETS for column in TargetEvidence(dated, target).trend_columns()),
        ).select_from(dated.join(recent, bucket == recent.c.bucket_start))
        .group_by(bucket, recent.c.total).order_by(bucket)
    )


def trend_target(row, target: str) -> TrendTarget:
    return TrendTarget(
        predicted_count=row[f"{target}_predicted_count"], measured_count=row[f"{target}_measured_count"],
        paired_metrics=target_metrics(row, target),
        **{name: finite_number(row[f"{target}_{name}"]) for name in (
            "predicted_mean", "measured_mean", "paired_predicted_mean", "paired_measured_mean",
        )},
    )


def trend_result(session: Session, cohort, row, filters: QualityFilters) -> Trends:
    rows = session.execute(trend_query(cohort, filters)).mappings().all()
    total = rows[0].total if rows else 0
    return Trends(
        interval=filters.trend_interval, limit=filters.trend_limit,
        unavailable_timestamp_count=row.wafer_count - row.manufacturing_timestamp,
        eligible_bucket_count=total, omitted_bucket_count=total - len(rows),
        omitted_wafer_count=row.manufacturing_timestamp - sum(bucket.wafer_count for bucket in rows),
        buckets=[
            TrendBucket(
                start=bucket.bucket_start, wafer_count=bucket.wafer_count,
                selected_prediction_count=bucket.selected_prediction_count,
                **{target: trend_target(bucket, target) for target in TARGETS},
            ) for bucket in rows
        ],
    )


def investigation_query(cohort, target: str, limit: int):
    c = cohort.c
    evidence = TargetEvidence(cohort, target)
    magnitude = func.abs(evidence.error)
    return (
        select(
            c.wafer_id, c.source_wafer_id, c.equipment, c.runstart, c.prediction_id, c.measurement_id,
            c.model_version, evidence.predicted.label("predicted_value"), evidence.measured.label("measured_value"),
            evidence.error.label("signed_error"), magnitude.label("absolute_error"), c.has_warning,
            c.other_warning_codes.label("has_other_warning_codes"), *(c[code] for code in WARNING_CODES),
            c.quality_observation_id, c.quality_overall.is_not(None).label("quality_overall_available"),
        ).where(evidence.paired).order_by(magnitude.desc(), c.wafer_id).limit(limit)
    )


def investigation_target(session: Session, cohort, target: str, limit: int, eligible: int) -> InvestigationTarget:
    rows = session.execute(investigation_query(cohort, target, limit)).mappings().all() if eligible and limit else []
    items = [
        InvestigationReference(
            **{name: row[name] for name in InvestigationReference.model_fields if name != "warning_codes"},
            warning_codes=[code for code in WARNING_CODES if row[code]] if row.has_warning is not None else None,
        ) for row in rows
    ]
    return InvestigationTarget(eligible_count=eligible, omitted_count=eligible - len(items), items=items)


@router.get("/quality")
def quality(request: Request, response: Response, user: CurrentUser,
            filters: Annotated[QualityFilters, Query()]) -> QualityResponse:
    cohort = wafer_cohort(user.id, filters)
    with owner_transaction(request.app.state.sessions, user.id, read_only_snapshot=True) as session:
        session.execute(text("SET LOCAL extra_float_digits = 3"))
        row = session.execute(summary_query(cohort)).mappings().one()
        versions = version_composition(session, cohort, row.selected_prediction)
        trends = trend_result(session, cohort, row, filters)
        paired = {target: target_metrics(row, target) for target in TARGETS}
        investigation = {
            target: investigation_target(session, cohort, target, filters.investigation_limit, metrics.paired_count)
            for target, metrics in paired.items()
        }

    response.headers["Cache-Control"] = "no-store"
    return QualityResponse(
        filters=filters, cohort=CohortInfo(wafer_count=row.wafer_count), coverage=coverage_result(Coverage, row),
        model_versions=versions, recorded_quality=quality_result(row), recorded_stability=stability_result(row),
        quality_stability=[
            QualityStabilityCell(
                quality_overall=label, stable_state=state,
                wafers=proportion(row[f"cell_{label}_{state}"], row.wafer_count),
            ) for label, state in QUALITY_STABILITY_STATES
        ],
        warnings=warning_result(row), paired=PairedTargets(**paired), trends=trends,
        investigation=Investigation(limit_per_target=filters.investigation_limit, **investigation),
    )


def equipment_query(cohort, filters: EquipmentFilters):
    equipment = cohort.c.equipment.collate("C")
    inventory = select(
        equipment.label("equipment"), func.count().label("wafer_count"),
    ).group_by(equipment).cte("equipment_inventory")
    key = inventory.c.equipment
    totals = select(
        func.count().label("total_group_count"),
        func.coalesce(func.sum(inventory.c.wafer_count), 0).label("total_wafer_count"),
        func.coalesce(func.sum(inventory.c.wafer_count).filter(key.is_(None)), 0).label("missing_equipment_wafer_count"),
    ).subquery()
    page = select(key).order_by(key.asc().nulls_last()).limit(filters.group_limit).offset(filters.group_offset).subquery()
    # Two equality keys keep SQL NULL separate from any stored text and permit a hash join.
    match = and_(
        equipment.is_(None) == page.c.equipment.is_(None),
        func.coalesce(equipment, "") == func.coalesce(page.c.equipment, ""),
    )
    summaries = (
        select(page.c.equipment, *summary_columns(cohort), *ingestion_columns(cohort))
        .select_from(cohort.join(page, match)).group_by(page.c.equipment).subquery()
    )
    # Preserve inventory counts even when the selected page is empty.
    return (
        select(*totals.c, *summaries.c).select_from(totals.outerjoin(summaries, true()))
        .order_by(summaries.c.equipment.asc().nulls_last())
    )


@router.get("/equipment")
def equipment(request: Request, response: Response, user: CurrentUser,
              filters: Annotated[EquipmentFilters, Query()]) -> EquipmentResponse:
    cohort = select(wafer_cohort(user.id, filters)).cte("equipment_cohort")
    with owner_transaction(request.app.state.sessions, user.id, read_only_snapshot=True) as session:
        session.execute(text("SET LOCAL extra_float_digits = 3"))
        rows = session.execute(equipment_query(cohort, filters)).mappings().all()

    totals = rows[0]
    groups = [
        EquipmentGroup(
            equipment=row.equipment, wafer_count=row.wafer_count, coverage=coverage_result(Coverage, row),
            ingestion_sources=ingestion_result(row), unavailable_runstart_count=row.wafer_count - row.manufacturing_timestamp,
            recorded_quality=quality_result(row), recorded_stability=stability_result(row), warnings=warning_result(row),
            paired=PairedTargets(**{target: target_metrics(row, target) for target in TARGETS}),
        )
        for row in rows if row.wafer_count is not None
    ]
    returned_wafers = sum(group.wafer_count for group in groups)
    response.headers["Cache-Control"] = "no-store"
    return EquipmentResponse(
        filters=filters, cohort=CohortInfo(wafer_count=totals.total_wafer_count), groups=groups,
        inventory=EquipmentInventory(
            total_group_count=totals.total_group_count, returned_group_count=len(groups),
            omitted_group_count=totals.total_group_count - len(groups), returned_wafer_count=returned_wafers,
            omitted_wafer_count=totals.total_wafer_count - returned_wafers,
            missing_equipment_wafer_count=totals.missing_equipment_wafer_count,
        ),
        drill_down=EquipmentDrillDown(),
    )
