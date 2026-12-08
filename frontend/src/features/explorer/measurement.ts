import { parseSensor } from '../metrology/inputs'

export const historicalReference = 'apc_spc_AlCu_inputs_outputs.csv'
const identifier = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
export type SourceType = 'manual' | 'infineon_alcu'
export type ObservationProvenance = {
  source_type: SourceType
  source_reference: string
  source_wafer_id: string | null
  measured_at: string | null
}
export interface MeasurementPayload {
  measured_mean_thickness: number | null
  measured_mean_resistance: number | null
  provenance: ObservationProvenance
}

export function prepareMeasurement(thickness: string, resistance: string, sourceType: SourceType, reference: string,
  sourceId: string, measuredAt: string, storedId: string | null): MeasurementPayload {
  const t = parseSensor(thickness)
  const r = parseSensor(resistance)
  if (t === undefined || r === undefined || (t !== null && t <= 0) || (r !== null && r <= 0)) throw new Error('Each measured value must be finite and greater than zero.')
  if (t === null && r === null) throw new Error('Enter at least one measured target.')
  return { measured_mean_thickness: t, measured_mean_resistance: r,
    provenance: prepareProvenance(sourceType, reference, sourceId, measuredAt, storedId) }
}

export function prepareProvenance(sourceType: SourceType, reference: string, sourceId: string,
  measuredAt: string, storedId: string | null, event = 'measurement'): ObservationProvenance {
  if (!identifier.test(reference) || (sourceId && !identifier.test(sourceId))) throw new Error('Use a source reference and valid identifiers of up to 128 characters. Start with a letter or digit and use only letters, digits, periods, underscores or hyphens.')
  if (sourceType === 'infineon_alcu' && (!sourceId || sourceId !== storedId || reference !== historicalReference)) {
    throw new Error('Historical provenance requires the exact source wafer ID and original AlCu filename.')
  }
  if (measuredAt && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(measuredAt) || !Number.isFinite(Date.parse(measuredAt)))) {
    throw new Error('Use a ' + event + ' timestamp with seconds and an explicit timezone, or leave it blank.')
  }
  return { source_type: sourceType, source_reference: reference, source_wafer_id: sourceId || null, measured_at: measuredAt || null }
}
