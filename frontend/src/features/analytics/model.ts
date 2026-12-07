import { ApiError, apiRequest } from '../../lib/api/client'
import type { CurrentModel, Target } from '../../lib/api/contracts'

export const targetLabels = { mean_thickness: 'Mean thickness', mean_resistance: 'Mean resistance' }
export interface Metrics {
  mae: number
  rmse: number
  mape_percent: number
  r2: number
  bias: number
}
interface Interval {
  target: Target
  model: string
  metric: 'MAE' | 'RMSE' | 'MAPE (%)' | 'R2' | 'Bias'
  point_estimate: number
  lower: number
  upper: number
  valid_replicates: number
  clusters: number
}
export interface Feature {
  feature: string
  mean_absolute_contribution: number
  relative_importance_percent: number
}
export interface AnalyticsModel extends CurrentModel {
  targets: Target[]
  physical_unit_verified: false
  input_requirements: { apc_feature_count: number; required_columns: string[] }
  target_configurations: Record<Target, { name: string; algorithm: string; include_equipment: boolean; input_columns: string[]; missing_strategy: string }>
  final_evaluation: CurrentModel['final_evaluation'] & {
    metrics: Record<Target, Metrics>
    reference_baselines: Record<Target, { name: string; mae: number; mae_improvement_percent: number }>
    bootstrap: { primary_cluster: string; method: string; confidence_level: number; repetitions: number; intervals: Interval[] } | null
  }
  global_explainability: { population: string; sample_count: number; method: string; top_features: Record<Target, Feature[]> } | null
  limitations: string[]
}

const count = (n: number) => Number.isSafeInteger(n) && n >= 0
const hasText = (v: unknown) => typeof v === 'string' && v.trim().length > 0
const strings = (v: unknown) => Array.isArray(v) && v.every(s => typeof s === 'string')
function invalid(): never {
  throw new ApiError(200, 'invalid_response', 'The model service returned incomplete or incompatible evidence.')
}

export async function readAnalyticsModel(token: string, signal: AbortSignal) {
  const model = await apiRequest<AnalyticsModel>('/api/v1/models/current', { token, signal })
  if (!hasText(model?.model_version) || model.output_scale !== 'dataset_units' || model.physical_unit_verified !== false ||
      !Array.isArray(model.targets) || !strings(model.limitations) || !count(model.input_requirements?.apc_feature_count) ||
      !strings(model.input_requirements.required_columns)) invalid()
  const evaluation = model.final_evaluation
  if (evaluation?.partition !== 'reserved_chronological_final_test' || !count(evaluation.sample_count)) invalid()
  const global = model.global_explainability
  if (global != null && (!count(global.sample_count) || !hasText(global.method) || !hasText(global.population))) invalid()
  const bootstrap = evaluation.bootstrap
  if (bootstrap != null && (!hasText(bootstrap.primary_cluster) || !hasText(bootstrap.method) ||
      !Number.isFinite(bootstrap.confidence_level) || !(bootstrap.confidence_level > 0 && bootstrap.confidence_level < 1) || !count(bootstrap.repetitions) ||
      !Array.isArray(bootstrap.intervals) || !bootstrap.intervals.every(row => row && model.targets.includes(row.target) &&
        typeof row.model === 'string' && ['MAE', 'RMSE', 'R2', 'MAPE (%)', 'Bias'].includes(row.metric) &&
        [row.lower, row.upper, row.point_estimate].every(Number.isFinite) && row.upper >= row.lower &&
        count(row.clusters) && count(row.valid_replicates)))) invalid()
  for (const target of model.targets) {
    if (target !== 'mean_thickness' && target !== 'mean_resistance') invalid()
    const config = model.target_configurations?.[target]
    const m = evaluation.metrics?.[target]
    const b = evaluation.reference_baselines?.[target]
    if (!hasText(config?.name) || !hasText(config.algorithm) || !strings(config.input_columns) || !hasText(config.missing_strategy) ||
        typeof config.include_equipment !== 'boolean' || !m || !hasText(b?.name) ||
        ![m.mae, m.rmse, m.mape_percent, m.bias, m.r2, b.mae, b.mae_improvement_percent].every(Number.isFinite) ||
        m.mae < 0 || b.mae < 0) invalid()
    const features = global?.top_features?.[target]
    if (global && (!Array.isArray(features) || !features.every(row => row && typeof row.feature === 'string' &&
      Number.isFinite(row.mean_absolute_contribution) && row.mean_absolute_contribution >= 0 &&
      Number.isFinite(row.relative_importance_percent) && row.relative_importance_percent >= 0 && row.relative_importance_percent <= 100))) invalid()
  }
  return model
}
