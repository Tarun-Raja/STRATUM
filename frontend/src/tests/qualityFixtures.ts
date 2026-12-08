// Synthetic frontend fixtures. They do not represent application or research records.
import type { QualityObservation } from '../features/explorer/contracts'
import type { Target } from '../lib/api/contracts'
import type { CohortFilters, OverviewResponse, Proportion, QualityFilters, QualityResponse } from '../features/quality/contracts'
import { detail } from './explorerFixtures'

const proportion = (count: number, denominator: number): Proportion => ({
  count, denominator, proportion: denominator ? count / denominator : null,
})
const labels = ['good', 'bad', 'unavailable'] as const
const states = ['stable', 'unstable', 'unavailable'] as const

export function analyticsFixtures(params = new URLSearchParams(), total = 4) {
  const filters: CohortFilters = {
    equipment: params.get('equipment'),
    model_version: params.get('model_version'),
    ingestion_source: params.get('ingestion_source') as CohortFilters['ingestion_source'],
    runstart_from: params.get('runstart_from'),
    runstart_before: params.get('runstart_before'),
  }
  const pairs = total ? 2 : 0
  const covered = total ? 1 : 0
  const count = (value: number) => proportion(total ? value : 0, total)
  const cohort: QualityResponse['cohort'] = {
    wafer_count: total, prediction_association: 'latest_persisted_prediction',
    prediction_order: ['created_at_desc', 'id_desc'], output_scale: 'dataset_units',
  }
  const coverage = {
    selected_prediction: count(total), no_prediction: count(0), measurement_record: count(2),
    any_pair: count(2), quality_observation: count(1), known_overall_quality: count(1),
    known_stability: count(1), recorded_overall_bad: count(0), any_warning: count(2),
    thickness_measured: count(2), resistance_measured: count(2), both_measured: count(2),
    thickness_paired: count(2), resistance_paired: count(2), no_measurement_record: count(2),
    no_valid_measurement: count(2), no_quality_observation: count(3),
  }
  const overview: OverviewResponse = {
    filters, cohort, coverage, ingestion_sources: { manual: covered, upload: total - covered, replay: 0, other: 0 },
  }
  const label = (known: number) => ({
    good_count: known, bad_count: 0, unavailable_count: total - known,
    known: count(known), good_among_known: proportion(known, known), bad_among_known: proportion(0, known),
  })
  const paired = (resistance = false, available = Boolean(pairs)) => ({
    paired_count: available ? pairs : 0, mape_count: available ? pairs : 0, mape_excluded_count: 0,
    paired_model_version_count: available ? 2 : 0, mixed_versions: available,
    mae: available ? (resistance ? 2.5e-6 : 0) : null, rmse: available ? (resistance ? 3e-6 : 0) : null,
    mape_percent: available ? (resistance ? 1.234567 : 0) : null, bias: available ? (resistance ? -1e-6 : 0) : null,
  })
  const targets = (hasPair: boolean) => {
    function trendTarget(target: Target) {
      const scale = target === 'mean_thickness' ? 1 : 0.00001
      return {
        predicted_count: hasPair ? 3 : 1, measured_count: hasPair ? 2 : 0,
        predicted_mean: (hasPair ? 99 : 88) * scale, measured_mean: hasPair ? 23 * scale : null,
        paired_predicted_mean: hasPair ? (target === 'mean_thickness' ? 23 : 22) * scale : null,
        paired_measured_mean: hasPair ? 23 * scale : null,
        paired_metrics: paired(target === 'mean_resistance', hasPair),
      }
    }
    return { mean_thickness: trendTarget('mean_thickness'), mean_resistance: trendTarget('mean_resistance') }
  }
  const interval = (params.get('trend_interval') ?? 'month') as QualityFilters['trend_interval']
  const limit = Number(params.get('trend_limit') ?? 24)
  const investigationLimit = Number(params.get('investigation_limit') ?? 10)
  function targetList(scale: number): QualityResponse['investigation']['mean_thickness'] {
    const error = scale === 1 ? 0 : -scale
    const first = {
      wafer_id: detail.id, source_wafer_id: detail.source_wafer_id, equipment: detail.equipment, runstart: detail.runstart,
      prediction_id: detail.prediction_history[0]!.id, measurement_id: 'aa646b1c-ae3b-4cc5-8f95-94e048fc216b', model_version: 'synthetic-a',
      predicted_value: 23 * scale + error, measured_value: 23 * scale, signed_error: error, absolute_error: Math.abs(error),
      has_warning: true, warning_codes: ['ELEVATED_MISSINGNESS', 'EXTREME_SENSOR_VALUES'], has_other_warning_codes: true,
      quality_observation_id: '12345678-1234-4321-abcd-123456789000', quality_overall_available: true,
    } satisfies QualityResponse['investigation']['mean_thickness']['items'][number]
    const second = { ...first, wafer_id: '00000000-0000-4000-8000-000000000012', source_wafer_id: 'TEST-WAFER-02',
      model_version: 'synthetic-b', quality_observation_id: null, quality_overall_available: false }
    const items = pairs ? [first, second].slice(0, investigationLimit) : []
    return { eligible_count: pairs, omitted_count: pairs - items.length, items }
  }
  const quality: QualityResponse = {
    filters: { ...filters, trend_interval: interval, trend_limit: limit, investigation_limit: investigationLimit }, cohort, coverage,
    model_versions: {
      prediction_count: total, distinct_version_count: pairs, mixed_versions: Boolean(pairs),
      versions: total ? [{ model_version: 'synthetic-a', prediction_count: total - 1 }, { model_version: 'synthetic-b', prediction_count: 1 }] : [],
      limit: 50, omitted_version_count: 0, omitted_prediction_count: 0,
    },
    recorded_quality: { quality_thickness: label(covered), quality_resistance: label(0), quality_resistivity: label(0), quality_overall: label(covered) },
    recorded_stability: {
      stable_count: 0, unstable_count: covered, unavailable_count: total - covered, known: count(1),
      stable_among_known: proportion(0, covered), unstable_among_known: proportion(covered, covered),
    },
    quality_stability: labels.flatMap(quality_overall => states.map(stable_state => ({
      quality_overall, stable_state, wafers: count(quality_overall === 'good' && stable_state === 'unstable' ? 1 :
        quality_overall === 'unavailable' && stable_state === 'unavailable' ? 3 : 0),
    }))),
    warnings: {
      selected_prediction_count: total, available: count(total), unavailable: count(0), any_warning: count(2), no_warning: count(2),
      codes: { ELEVATED_MISSINGNESS: count(2), EXTREME_SENSOR_VALUES: count(2), UNKNOWN_EQUIPMENT: count(0), MISSING_EQUIPMENT: count(0) },
      other_codes: count(1),
    },
    paired: { bias_convention: 'predicted_minus_measured', mean_thickness: paired(), mean_resistance: paired(true) },
    trends: {
      time_basis: 'manufacturing_runstart', interval, limit, unavailable_timestamp_count: 0, eligible_bucket_count: total ? 2 : 0,
      omitted_bucket_count: total && limit === 1 ? 1 : 0, omitted_wafer_count: total && limit === 1 ? 1 : 0,
      buckets: total ? [
        { start: '2026-01-01T00:00:00', wafer_count: 1, selected_prediction_count: 1, ...targets(false) },
        { start: '2026-02-01T00:00:00', wafer_count: 3, selected_prediction_count: 3, ...targets(true) },
      ].slice(-limit) : [],
    },
    investigation: {
      selection: 'largest_absolute_error_then_wafer_id_asc', signed_error_convention: 'predicted_minus_measured',
      limit_per_target: investigationLimit, mean_thickness: targetList(1), mean_resistance: targetList(1e-5),
    },
  }
  return { quality, overview }
}

export const qualityReceipt: QualityObservation = {
  id: '12345678-1234-4321-abcd-123456789000', wafer_id: detail.id, job_id: '12345678-1234-4321-abcd-123456789001',
  received_at: '2026-12-07T14:45:00Z', quality_thickness: 'good', quality_resistance: null,
  quality_resistivity: 'bad', quality_overall: 'good', stable_state: 'unstable',
  provenance: { source_type: 'manual', source_reference: 'synthetic-observation-01', source_wafer_id: detail.source_wafer_id,
    measured_at: '2026-12-06T12:30:00Z' },
}
