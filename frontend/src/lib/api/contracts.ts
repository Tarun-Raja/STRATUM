export interface Credentials {
  email: string
  password: string
}

export interface User {
  id: string
  email: string
  active: boolean
  created_at: string
}

export interface Token {
  access_token: string
  token_type: 'bearer'
  expires_in: number
}

export interface Readiness {
  status: 'ready' | 'degraded'
  database: boolean
  model: boolean
}

export interface WaferListItem {
  id: string
  source_record_key: string
  source_wafer_id: string | null
  source_row: number | null
  job_id: string
  lot: string | null
  bat_id: string | null
  equipment: string | null
  machine: string | null
  slot: string | null
  batchstart: string | null
  batchend: string | null
  runstart: string | null
  runend: string | null
  created_at: string
  latest_prediction: {
    id: string
    model_version: string
    created_at: string
    predictions: Record<Target, number>
    warnings: { has_warning: boolean | null; codes: string[] | null }
  } | null
}

export interface WaferPage {
  total: number
  items: WaferListItem[]
  offset: number
  limit: number
  output_scale: 'dataset_units'
}

export type Target = 'mean_thickness' | 'mean_resistance'

// Projection of the fields read by Overview. Other model details stay unused here.
export interface CurrentModel {
  model_version: string
  output_scale: 'dataset_units'
  final_evaluation: {
    partition: string
    sample_count: number
    metrics: Record<Target, { mape_percent: number }>
    reference_baselines: Record<Target, { name: string; mae_improvement_percent: number }>
  }
}
