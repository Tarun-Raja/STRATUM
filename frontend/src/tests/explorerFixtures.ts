// Test-only synthetic observations. Feature names follow the committed portable schema.
import { readFileSync } from 'node:fs'
import type { ModelSchema, Warnings } from '../features/metrology/contracts'
import type { Attribution, Explanation, WaferDetail } from '../features/explorer/contracts'
import type { MeasurementPayload } from '../features/explorer/measurement'
import type { Target } from '../lib/api/contracts'
import { wafers } from './fixtures'

export const schema: ModelSchema = JSON.parse(readFileSync('../ml/results/inference_schema.json', 'utf8'))
const row = wafers.items[0]!
const latest = row.latest_prediction!
const warnings: Warnings = { codes: ['ELEVATED_MISSINGNESS'], has_warning: true, missing_apc_inputs: 1,
  extreme_apc_inputs: 0, constant_feature_deviations: 0, previously_unobserved_features: 0, calibrated_uncertainty: false }
export const detail: WaferDetail = {
  quality_observation: null,
  ...row, machine: 'TEST-PVD-02', lot: 'TEST-LOT-14', bat_id: 'TEST-BATCH-07', slot: '06',
  batchstart: '2024-06-01T12:50:00', batchend: null, runend: '2024-06-01T13:20:00',
  inputs: { ...Object.fromEntries(schema.apc_features.map((n, i) => [n, i === 1 ? null : (i + 1) * 0.125])), equipment: row.equipment },
  prediction_history: [{ ...latest, warnings: { ...warnings } }, { ...latest, model_version: 'synthetic-previous',
    id: '00000000-0000-4000-8000-000000000004', created_at: '2026-11-24T02:14:00Z', warnings: ['legacy diagnostic'] }],
  measurements: [], measurement_comparisons: [], output_scale: 'dataset_units',
}

export function explanation(top_n: number): Explanation {
  function make(target: Target): Attribution {
    const prediction = latest.predictions[target]
    const factor = target === 'mean_thickness' ? 0.8 : 3e-7
    const top_features = schema.apc_features.slice(0, top_n).map((feature, i) => {
      const contribution = factor * (i % 2 === 0 ? 1 : -1) / (i + 1)
      return { feature, input_value: detail.inputs[feature]!, input_missing: detail.inputs[feature] === null,
        contribution, absolute_contribution: Math.abs(contribution),
        direction: contribution > 0 ? 'increases_prediction' as const : 'decreases_prediction' as const }
    })
    const total = factor * .91
    const sum = top_features.reduce((acc, f) => acc + f.contribution, 0)
    const other = total - sum
    const base = prediction - total
    const reconstructed = base + sum + other
    return { target, method: 'XGBoost native TreeSHAP', output_scale: 'Original dataset target scale',
      aggregation: 'Sum of transformed-feature attributions by originating raw input', base_prediction: base, prediction, top_features,
      other_feature_contribution: other, total_feature_contribution: total, reconstructed_prediction: reconstructed,
      reconstruction_error: Math.abs(reconstructed - prediction), interpretation_warning: 'Feature contributions explain model behaviour, not physical causality.' }
  }
  return { wafer_id: row.id, prediction_id: latest.id, model_version: latest.model_version, top_n, output_scale: 'dataset_units',
    predictions: latest.predictions, warnings, explanations: { mean_thickness: make('mean_thickness'), mean_resistance: make('mean_resistance') },
    interpretation: 'Virtual metrology estimates for engineering review.', interpretation_restrictions: ['Dataset units.'] }
}

export const observation: MeasurementPayload = {
  measured_mean_thickness: 149.5, measured_mean_resistance: 0.00291,
  provenance: { source_type: 'manual', source_reference: 'TEST-INSTRUMENT-07', source_wafer_id: row.source_wafer_id, measured_at: null },
}
export function measured(body = observation): WaferDetail {
  function pair(value: number | null, t: Target) {
    if (value === null) return null
    const predicted = latest.predictions[t]
    const residual = value - predicted
    return { predicted_value: predicted, measured_value: value, signed_residual: residual, absolute_error: Math.abs(residual), absolute_percentage_error: Math.abs(residual) / value * 100 }
  }
  const measurement = { id: '00000000-0000-4000-8000-000000000014', job_id: '00000000-0000-4000-8000-000000000015',
    mean_thickness: body.measured_mean_thickness, mean_resistance: body.measured_mean_resistance, provenance: body.provenance,
    received_at: '2026-11-26T09:00:00Z', thickness_quality: null, resistance_quality: null, stable_state: null,
    thickness_points: null, resistance_points: null, resistivity_points: null }
  return { ...detail, measurements: [measurement], measurement_comparisons: [{ wafer_id: row.id, measurement_id: measurement.id, prediction_id: latest.id,
    model_version: latest.model_version, prediction_association: 'latest_persisted_prediction', mean_thickness: pair(measurement.mean_thickness, 'mean_thickness'),
    mean_resistance: pair(measurement.mean_resistance, 'mean_resistance') }] }
}
