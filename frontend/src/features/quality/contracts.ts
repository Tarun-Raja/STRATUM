import type { Target } from '../../lib/api/contracts'

export const qualityFields = {
  quality_thickness: 'Thickness quality',
  quality_resistance: 'Resistance quality',
  quality_resistivity: 'Resistivity quality',
  quality_overall: 'Overall quality',
} as const
export type QualityField = keyof typeof qualityFields
export type QualityLabel = 'good' | 'bad'
export type StabilityLabel = 'stable' | 'unstable'
export type IngestionSource = 'manual' | 'upload' | 'replay'
export type TrendInterval = 'day' | 'week' | 'month'
export const warningNames = {
  ELEVATED_MISSINGNESS: 'Elevated missingness',
  EXTREME_SENSOR_VALUES: 'Extreme sensor values',
  UNKNOWN_EQUIPMENT: 'Unknown equipment',
  MISSING_EQUIPMENT: 'Missing equipment',
} as const
type WarningCode = keyof typeof warningNames

export interface CohortFilters {
  equipment: string | null
  model_version: string | null
  ingestion_source: IngestionSource | null
  runstart_from: string | null
  runstart_before: string | null
}
export interface QualityFilters extends CohortFilters {
  trend_interval: TrendInterval
  trend_limit: number
  investigation_limit: number
}
interface Cohort {
  wafer_count: number
  prediction_association: 'latest_persisted_prediction'
  prediction_order: ['created_at_desc', 'id_desc']
  output_scale: 'dataset_units'
}
export interface Proportion {
  count: number
  denominator: number
  proportion: number | null
}
type OverviewCoverage = Record<'selected_prediction' | 'no_prediction' | 'measurement_record' |
  'any_pair' | 'quality_observation' | 'known_overall_quality' | 'known_stability' |
  'recorded_overall_bad' | 'any_warning', Proportion>
type Coverage = OverviewCoverage & Record<'thickness_measured' | 'resistance_measured' |
  'both_measured' | 'thickness_paired' | 'resistance_paired' | 'no_measurement_record' |
  'no_valid_measurement' | 'no_quality_observation', Proportion>
export interface OverviewResponse {
  filters: CohortFilters
  cohort: Cohort
  coverage: OverviewCoverage
  ingestion_sources: Record<IngestionSource | 'other', number>
}
interface QualityLabels {
  good_count: number
  bad_count: number
  unavailable_count: number
  known: Proportion
  good_among_known: Proportion
  bad_among_known: Proportion
}
interface StabilityLabels {
  stable_count: number
  unstable_count: number
  unavailable_count: number
  known: Proportion
  stable_among_known: Proportion
  unstable_among_known: Proportion
}
interface QualityStabilityCell {
  quality_overall: QualityLabel | 'unavailable'
  stable_state: StabilityLabel | 'unavailable'
  wafers: Proportion
}
interface Warnings {
  selected_prediction_count: number
  available: Proportion
  unavailable: Proportion
  any_warning: Proportion
  no_warning: Proportion
  other_codes: Proportion
  codes: Record<WarningCode, Proportion>
}
interface PairedMetrics {
  paired_count: number
  mape_count: number
  mape_excluded_count: number
  paired_model_version_count: number
  mixed_versions: boolean
  mae: number | null
  rmse: number | null
  mape_percent: number | null
  bias: number | null
}
interface TrendTarget {
  predicted_count: number
  measured_count: number
  predicted_mean: number | null
  measured_mean: number | null
  paired_predicted_mean: number | null
  paired_measured_mean: number | null
  paired_metrics: PairedMetrics
}
export interface TrendBucket extends Record<Target, TrendTarget> {
  start: string
  wafer_count: number
  selected_prediction_count: number
}
interface InvestigationReference {
  wafer_id: string
  source_wafer_id: string | null
  equipment: string | null
  runstart: string | null
  prediction_id: string
  measurement_id: string
  model_version: string
  predicted_value: number
  measured_value: number
  signed_error: number
  absolute_error: number
  has_warning: boolean | null
  warning_codes: WarningCode[] | null
  has_other_warning_codes: boolean | null
  quality_observation_id: string | null
  quality_overall_available: boolean
}
interface InvestigationTarget {
  eligible_count: number
  omitted_count: number
  items: InvestigationReference[]
}
export interface QualityResponse {
  filters: QualityFilters
  cohort: Cohort
  coverage: Coverage
  model_versions: {
    prediction_count: number
    distinct_version_count: number
    mixed_versions: boolean
    versions: { model_version: string; prediction_count: number }[]
    limit: 50
    omitted_version_count: number
    omitted_prediction_count: number
  }
  recorded_quality: Record<QualityField, QualityLabels>
  recorded_stability: StabilityLabels
  quality_stability: QualityStabilityCell[]
  warnings: Warnings
  paired: Record<Target, PairedMetrics> & { bias_convention: 'predicted_minus_measured' }
  trends: {
    time_basis: 'manufacturing_runstart'
    interval: TrendInterval
    limit: number
    unavailable_timestamp_count: number
    eligible_bucket_count: number
    omitted_bucket_count: number
    omitted_wafer_count: number
    buckets: TrendBucket[]
  }
  investigation: Record<Target, InvestigationTarget> & {
    selection: 'largest_absolute_error_then_wafer_id_asc'
    signed_error_convention: 'predicted_minus_measured'
    limit_per_target: number
  }
}
