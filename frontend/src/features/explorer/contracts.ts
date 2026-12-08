import type { Target, WaferListItem } from '../../lib/api/contracts'
import type { Warnings } from '../metrology/contracts'
import type { ObservationProvenance } from './measurement'
import type { QualityField, QualityLabel, StabilityLabel } from '../quality/contracts'

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Prediction = NonNullable<WaferListItem['latest_prediction']>
export type HistoryRecord = Omit<Prediction, 'warnings'> & { warnings: Record<string, Json> | Json[] }

export interface MeasurementRecord {
  id: string
  job_id: string
  received_at: string
  mean_thickness: number | null
  mean_resistance: number | null
  provenance: Record<string, Json>
  thickness_quality: string | null
  resistance_quality: string | null
  stable_state: string | null
  thickness_points: Json[] | null
  resistance_points: Json[] | null
  resistivity_points: Json[] | null
}

interface TargetComparison {
  predicted_value: number
  measured_value: number
  signed_residual: number
  absolute_error: number
  absolute_percentage_error: number | null
}
export interface Comparison extends Record<Target, TargetComparison | null> {
  wafer_id: string
  measurement_id: string
  prediction_id: string | null
  model_version: string | null
  prediction_association: 'latest_persisted_prediction'
}
export interface WaferDetail extends Omit<WaferListItem, 'latest_prediction'> {
  inputs: Record<string, number | string | null> & { equipment: string | null }
  prediction_history: HistoryRecord[]
  measurements: MeasurementRecord[]
  measurement_comparisons: Comparison[]
  quality_observation: QualityObservation | null
  output_scale: 'dataset_units'
}
export interface QualityPayload extends Record<QualityField, QualityLabel | null> {
  stable_state: StabilityLabel | null
  provenance: ObservationProvenance
}
export interface QualityObservation extends QualityPayload {
  id: string
  wafer_id: string
  job_id: string
  received_at: string
}
export interface Feature {
  feature: string
  input_value: number | string | null
  input_missing: boolean
  contribution: number
  absolute_contribution: number
  direction: 'increases_prediction' | 'decreases_prediction' | 'neutral'
}
export interface Attribution {
  target: Target
  method: 'XGBoost native TreeSHAP'
  output_scale: 'Original dataset target scale'
  aggregation: 'Sum of transformed-feature attributions by originating raw input'
  base_prediction: number
  prediction: number
  top_features: Feature[]
  other_feature_contribution: number
  total_feature_contribution: number
  reconstructed_prediction: number
  reconstruction_error: number
  interpretation_warning: string
}
export interface Explanation {
  wafer_id: string
  prediction_id: string
  model_version: string
  top_n: number
  output_scale: 'dataset_units'
  predictions: Record<Target, number>
  warnings: Warnings
  explanations: Record<Target, Attribution>
  interpretation: string
  interpretation_restrictions: string[]
}

export const targets = ['mean_thickness', 'mean_resistance'] as const
export const targetNames = { mean_thickness: 'Mean thickness', mean_resistance: 'Mean resistance' }
export const waferPath = (id: string) => '/app/wafers/' + encodeURIComponent(id)
