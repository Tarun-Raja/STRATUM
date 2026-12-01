// Synthetic API fixtures. Used by tests only.
import type { CurrentModel, Token, User, WaferListItem, WaferPage } from '../lib/api/contracts'

export const user: User = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'browser-review@example.test',
  active: true,
  created_at: '2026-11-01T00:00:00Z',
}
export const token: Token = { access_token: 'synthetic-session-token', token_type: 'bearer', expires_in: 900 }
export const ready = { status: 'ready', database: true, model: true } as const

const wafer: WaferListItem = {
  id: '00000000-0000-4000-8000-000000000011',
  source_record_key: 'synthetic-browser-fixture',
  source_wafer_id: 'TEST-WAFER-01',
  source_row: 1,
  job_id: '00000000-0000-4000-8000-000000000002',
  lot: null,
  bat_id: null,
  equipment: 'equipment_test',
  machine: null,
  slot: null,
  batchstart: null,
  batchend: null,
  runstart: '2024-06-01T13:14:00',
  runend: null,
  created_at: '2026-11-25T02:14:00Z',
  latest_prediction: {
    id: '00000000-0000-4000-8000-000000000003',
    model_version: '1.0.0',
    created_at: '2026-11-25T02:14:00Z',
    predictions: { mean_thickness: 150.2, mean_resistance: .0029 },
    warnings: { has_warning: null, codes: null },
  },
}

export const wafers: WaferPage = {
  total: 27,
  items: [wafer, ...[2, 3].map((index) => ({
    ...wafer,
    id: `00000000-0000-4000-8000-00000000001${index}`,
    source_wafer_id: `TEST-WAFER-0${index}`,
    equipment: index === 2 ? null : 'equipment_test_2',
    latest_prediction: index === 2 ? null : wafer.latest_prediction,
  }))],
  offset: 0,
  limit: 5,
  output_scale: 'dataset_units',
}

export const model: CurrentModel = {
  model_version: '1.0.0',
  output_scale: 'dataset_units',
  final_evaluation: {
    partition: 'reserved_chronological_final_test',
    sample_count: 19,
    metrics: { mean_thickness: { mape_percent: 1.23 }, mean_resistance: { mape_percent: 2.34 } },
    reference_baselines: {
      mean_thickness: { name: 'Equipment Mean', mae_improvement_percent: 3.45 },
      mean_resistance: { name: 'Global Mean', mae_improvement_percent: 4.56 },
    },
  },
}

export function envelope(code: string, message: string, details: unknown = null) {
  return { error: { code, message, details } }
}
