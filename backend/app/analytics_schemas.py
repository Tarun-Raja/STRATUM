"""Query parameters and response contracts for persisted workspace analytics."""

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, NaiveDatetime, ValidationInfo, field_validator

from .wafers import LocalTimestamp

IngestionSource = Literal["manual", "upload", "replay"]
TrendInterval = Literal["day", "week", "month"]
TARGETS = ("mean_thickness", "mean_resistance")
QUALITY_FIELDS = ("quality_thickness", "quality_resistance", "quality_resistivity", "quality_overall")
WARNING_CODES = ("ELEVATED_MISSINGNESS", "EXTREME_SENSOR_VALUES", "UNKNOWN_EQUIPMENT", "MISSING_EQUIPMENT")
VERSION_LIMIT = 50
EQUIPMENT_GROUP_LIMIT = 50


class CohortFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")

    equipment: str | None = Field(default=None, min_length=1, max_length=255, pattern=r"^[^\x00-\x1f\x7f]+$")
    runstart_from: LocalTimestamp | None = None
    runstart_before: LocalTimestamp | None = None
    model_version: str | None = Field(default=None, max_length=32, pattern=r"^[A-Za-z0-9][A-Za-z0-9._+\-]*$")
    ingestion_source: IngestionSource | None = None

    @field_validator("equipment")
    @classmethod
    def reject_blank_equipment(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("Equipment must contain a non-whitespace character")
        return value

    @field_validator("runstart_before")
    @classmethod
    def require_ordered_range(cls, value: NaiveDatetime | None, info: ValidationInfo) -> NaiveDatetime | None:
        lower = info.data.get("runstart_from")
        if lower is not None and value is not None and lower >= value:
            raise ValueError("The exclusive bound must follow the inclusive bound")
        return value


class QualityFilters(CohortFilters):
    trend_interval: TrendInterval = "month"
    trend_limit: int = Field(default=24, ge=1, le=60)
    investigation_limit: int = Field(default=10, ge=0, le=50)


class EquipmentFilters(CohortFilters):
    group_limit: int = Field(default=EQUIPMENT_GROUP_LIMIT, ge=1, le=EQUIPMENT_GROUP_LIMIT)
    group_offset: int = Field(default=0, ge=0, le=2**31 - 1)


class CohortInfo(BaseModel):
    wafer_count: int
    prediction_association: Literal["latest_persisted_prediction"] = "latest_persisted_prediction"
    prediction_order: tuple[Literal["created_at_desc"], Literal["id_desc"]] = ("created_at_desc", "id_desc")
    output_scale: Literal["dataset_units"] = "dataset_units"


class Proportion(BaseModel):
    count: int
    denominator: int
    proportion: FiniteFloat | None


class OverviewCoverage(BaseModel):
    selected_prediction: Proportion
    no_prediction: Proportion
    measurement_record: Proportion
    any_pair: Proportion
    quality_observation: Proportion
    known_overall_quality: Proportion
    known_stability: Proportion
    recorded_overall_bad: Proportion
    any_warning: Proportion


class Coverage(OverviewCoverage):
    thickness_measured: Proportion
    resistance_measured: Proportion
    both_measured: Proportion
    thickness_paired: Proportion
    resistance_paired: Proportion
    no_measurement_record: Proportion
    no_valid_measurement: Proportion
    no_quality_observation: Proportion


class IngestionComposition(BaseModel):
    manual: int
    upload: int
    replay: int
    other: int


class VersionCount(BaseModel):
    model_version: str
    prediction_count: int


class VersionComposition(BaseModel):
    prediction_count: int
    distinct_version_count: int
    mixed_versions: bool
    versions: list[VersionCount]
    limit: Literal[50] = VERSION_LIMIT
    omitted_version_count: int
    omitted_prediction_count: int


class OverviewResponse(BaseModel):
    filters: CohortFilters
    cohort: CohortInfo
    coverage: OverviewCoverage
    ingestion_sources: IngestionComposition


class QualityLabels(BaseModel):
    good_count: int
    bad_count: int
    unavailable_count: int
    known: Proportion
    good_among_known: Proportion
    bad_among_known: Proportion


class QualityDistributions(BaseModel):
    quality_thickness: QualityLabels
    quality_resistance: QualityLabels
    quality_resistivity: QualityLabels
    quality_overall: QualityLabels


class StabilityLabels(BaseModel):
    stable_count: int
    unstable_count: int
    unavailable_count: int
    known: Proportion
    stable_among_known: Proportion
    unstable_among_known: Proportion


class QualityStabilityCell(BaseModel):
    quality_overall: Literal["good", "bad", "unavailable"]
    stable_state: Literal["stable", "unstable", "unavailable"]
    wafers: Proportion


class WarningCodes(BaseModel):
    ELEVATED_MISSINGNESS: Proportion
    EXTREME_SENSOR_VALUES: Proportion
    UNKNOWN_EQUIPMENT: Proportion
    MISSING_EQUIPMENT: Proportion


class Warnings(BaseModel):
    selected_prediction_count: int
    available: Proportion
    unavailable: Proportion
    any_warning: Proportion
    no_warning: Proportion
    codes: WarningCodes
    other_codes: Proportion


class PairedMetrics(BaseModel):
    paired_count: int
    mape_count: int
    mape_excluded_count: int
    paired_model_version_count: int
    mixed_versions: bool
    mae: FiniteFloat | None
    rmse: FiniteFloat | None
    mape_percent: FiniteFloat | None
    bias: FiniteFloat | None


class PairedTargets(BaseModel):
    bias_convention: Literal["predicted_minus_measured"] = "predicted_minus_measured"
    mean_thickness: PairedMetrics
    mean_resistance: PairedMetrics


class TrendTarget(BaseModel):
    predicted_count: int
    measured_count: int
    predicted_mean: FiniteFloat | None
    measured_mean: FiniteFloat | None
    paired_predicted_mean: FiniteFloat | None
    paired_measured_mean: FiniteFloat | None
    paired_metrics: PairedMetrics


class TrendBucket(BaseModel):
    start: NaiveDatetime
    wafer_count: int
    selected_prediction_count: int
    mean_thickness: TrendTarget
    mean_resistance: TrendTarget


class Trends(BaseModel):
    time_basis: Literal["manufacturing_runstart"] = "manufacturing_runstart"
    interval: TrendInterval
    limit: int
    unavailable_timestamp_count: int
    eligible_bucket_count: int
    omitted_bucket_count: int
    omitted_wafer_count: int
    buckets: list[TrendBucket]


class InvestigationReference(BaseModel):
    wafer_id: UUID
    source_wafer_id: str | None
    equipment: str | None
    runstart: NaiveDatetime | None
    prediction_id: UUID
    measurement_id: UUID
    model_version: str
    predicted_value: FiniteFloat
    measured_value: FiniteFloat
    signed_error: FiniteFloat
    absolute_error: FiniteFloat
    has_warning: bool | None
    warning_codes: list[str] | None
    has_other_warning_codes: bool | None
    quality_observation_id: UUID | None
    quality_overall_available: bool


class InvestigationTarget(BaseModel):
    eligible_count: int
    omitted_count: int
    items: list[InvestigationReference]


class Investigation(BaseModel):
    selection: Literal["largest_absolute_error_then_wafer_id_asc"] = "largest_absolute_error_then_wafer_id_asc"
    signed_error_convention: Literal["predicted_minus_measured"] = "predicted_minus_measured"
    limit_per_target: int
    mean_thickness: InvestigationTarget
    mean_resistance: InvestigationTarget


class QualityResponse(BaseModel):
    filters: QualityFilters
    cohort: CohortInfo
    coverage: Coverage
    model_versions: VersionComposition
    recorded_quality: QualityDistributions
    recorded_stability: StabilityLabels
    quality_stability: list[QualityStabilityCell]
    warnings: Warnings
    paired: PairedTargets
    trends: Trends
    investigation: Investigation


class EquipmentInventory(BaseModel):
    order: Literal["equipment_c_asc_nulls_last"] = "equipment_c_asc_nulls_last"
    total_group_count: int
    returned_group_count: int
    omitted_group_count: int
    returned_wafer_count: int
    omitted_wafer_count: int
    missing_equipment_wafer_count: int


class EquipmentGroup(BaseModel):
    equipment: str | None
    wafer_count: int
    coverage: Coverage
    ingestion_sources: IngestionComposition
    unavailable_runstart_count: int
    recorded_quality: QualityDistributions
    recorded_stability: StabilityLabels
    warnings: Warnings
    paired: PairedTargets


class EquipmentDrillDown(BaseModel):
    quality_path: Literal["/api/v1/analytics/quality"] = "/api/v1/analytics/quality"
    wafers_path: Literal["/api/v1/wafers"] = "/api/v1/wafers"


class EquipmentResponse(BaseModel):
    filters: EquipmentFilters
    cohort: CohortInfo
    inventory: EquipmentInventory
    groups: list[EquipmentGroup]
    drill_down: EquipmentDrillDown
