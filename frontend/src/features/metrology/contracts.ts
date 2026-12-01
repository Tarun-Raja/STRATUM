import type { Target } from '../../lib/api/contracts'

export interface ModelSchema {
  schema_version: string
  apc_features: string[]
  fields: { equipment: { known_categories: string[] } }
}

export interface Warnings {
  has_warning: boolean
  codes: string[]
  missing_apc_inputs: number
  extreme_apc_inputs: number
  constant_feature_deviations: number
  previously_unobserved_features: number
  calibrated_uncertainty: false
}

export interface InferenceRecord {
  row_index: number
  equipment: string | null
  predictions: Record<Target, number>
  warnings: Warnings
}

export interface InferenceResult {
  job_id: string
  model_version: string
  record_count: number
  interpretation: string
  output_scale: 'dataset_units'
}

export interface SingleResult extends InferenceResult {
  wafer_id: string
  prediction_id: string
  records: [InferenceRecord]
}

export interface CsvIssue {
  row: number | null
  column: string | null
  code: string
  message: string
}

export interface BatchResult extends InferenceResult {
  status: 'succeeded'
  succeeded_count: number
  failed_count: number
  records: (InferenceRecord & { source_row: number; wafer_id: string; prediction_id: string })[]
}

export interface JobView {
  id: string
  source_type: string
  status: string
  record_count: number
  succeeded_count: number
  failed_count: number
  error_summary: { errors: CsvIssue[]; truncated: boolean } | null
}
