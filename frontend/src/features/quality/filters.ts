import { ApiError, apiRequest } from '../../lib/api/client'
import { targets } from '../explorer/contracts'
import { qualityFields, warningNames } from './contracts'
import type { CohortFilters, OverviewResponse, Proportion, QualityField, QualityFilters, QualityResponse } from './contracts'

export const cohortKeys = ['equipment', 'model_version', 'ingestion_source', 'runstart_from', 'runstart_before'] as const
export const filterKeys = [...cohortKeys, 'trend_interval', 'trend_limit', 'investigation_limit'] as const
export const channels = ['manual', 'upload', 'replay'] as const
export const intervals = ['day', 'week', 'month'] as const
const defaults = { trend_interval: 'month', trend_limit: '24', investigation_limit: '10' }
type FilterKey = typeof filterKeys[number]

export function filterValue(params: URLSearchParams, key: FilterKey) {
  return params.get(key) ?? (Object.hasOwn(defaults, key) ? defaults[key as keyof typeof defaults] : '')
}

function clock(value: string) {
  if (!value) return ''
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/.exec(value)
  const error = 'Use a valid source-clock timestamp, YYYY-MM-DDTHH:mm[:ss[.ffffff]], without a timezone.'
  if (!match || match[0] !== value) throw new Error(error)
  const [, y, m, d, h, min, s = '00', fraction = ''] = match
  const year = Number(y)
  const month = Number(m)
  const day = Number(d)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (!year || !days[month - 1] || day < 1 || day > days[month - 1]! ||
      Number(h) > 23 || Number(min) > 59 || Number(s) > 59) throw new Error(error)
  const precision = fraction.replace(/0+$/, '')
  return y + '-' + m + '-' + d + 'T' + h + ':' + min + ':' + s + (precision ? '.' + precision : '')
}

function bound(value: string, label: string, min: number, max: number) {
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
    throw new Error(label + ' must be a whole number from ' + min + ' to ' + max + '.')
  }
  return String(Number(value))
}

export function filterQuery(params: URLSearchParams) {
  for (const key of filterKeys) {
    if (params.getAll(key).length > 1) throw new Error('Each filter can appear only once.')
  }
  const equipment = filterValue(params, 'equipment')
  const model = filterValue(params, 'model_version')
  const source = filterValue(params, 'ingestion_source')
  const interval = filterValue(params, 'trend_interval')
  if (equipment && (!equipment.trim() || [...equipment].length > 255 ||
      [...equipment].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127))) {
    throw new Error('Use a nonblank equipment identifier of up to 255 characters without control characters.')
  }
  if (model && !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/.test(model)) {
    throw new Error('Use a model identifier of up to 32 characters beginning with a letter or digit.')
  }
  if (source && !channels.some(channel => channel === source)) throw new Error('Choose a supported ingestion channel.')
  if (!intervals.some(choice => choice === interval)) throw new Error('Choose day, week or month grouping.')
  const from = clock(filterValue(params, 'runstart_from'))
  const before = clock(filterValue(params, 'runstart_before'))
  if (from && before && from >= before) throw new Error('The exclusive end must follow the inclusive start.')
  const cohort = new URLSearchParams()
  const entries = [equipment, model, source, from, before]
  cohortKeys.forEach((key, i) => { if (entries[i]) cohort.set(key, entries[i]!) })
  const quality = new URLSearchParams(cohort)
  quality.set('trend_interval', interval)
  quality.set('trend_limit', bound(filterValue(params, 'trend_limit'), 'Trend bucket limit', 1, 60))
  quality.set('investigation_limit', bound(filterValue(params, 'investigation_limit'), 'Investigation limit', 0, 50))
  return { cohort: cohort.toString(), quality: quality.toString() }
}

export function filterError(error: unknown) {
  return error instanceof Error ? error.message : 'Review the cohort filters.'
}

function matches(filters: CohortFilters & Partial<QualityFilters>, query: string) {
  const params = new URLSearchParams(query)
  return cohortKeys.every(key => (key.startsWith('runstart') ? clock(filters[key] ?? '') || null : filters[key]) === params.get(key)) &&
    [...params].every(([key, value]) => (cohortKeys as readonly string[]).includes(key) ||
      String(filters[key as keyof QualityFilters]) === value)
}

function invalidResponse() {
  return new ApiError(200, 'invalid_response', 'The backend returned unexpected analytics evidence.')
}

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0
const isMetric = (value: number | null) => value === null || Number.isFinite(value)
function isProportion(value: Proportion | undefined) {
  return value != null && isCount(value.count) && isCount(value.denominator) && value.count <= value.denominator &&
    (value.denominator === 0 ? value.proportion === null :
      typeof value.proportion === 'number' && Number.isFinite(value.proportion) && value.proportion >= 0 && value.proportion <= 1)
}

function canRenderQuality(data: QualityResponse) {
  return isCount(data.cohort.wafer_count) &&
    [data.coverage.selected_prediction, data.coverage.measurement_record, data.coverage.any_pair, data.coverage.quality_observation,
      data.coverage.known_stability, data.coverage.any_warning, data.coverage.thickness_paired, data.coverage.resistance_paired].every(isProportion) &&
    (Object.keys(qualityFields) as QualityField[]).every(key => {
      const field = data.recorded_quality[key]
      return field && isCount(field.unavailable_count) &&
        [field.known, field.good_among_known, field.bad_among_known].every(isProportion)
    }) &&
    isCount(data.recorded_stability.unavailable_count) &&
    [data.recorded_stability.known, data.recorded_stability.stable_among_known, data.recorded_stability.unstable_among_known,
      data.warnings.available, data.warnings.unavailable, data.warnings.any_warning, data.warnings.no_warning, data.warnings.other_codes].every(isProportion) &&
    Boolean(data.warnings.codes) && (Object.keys(warningNames) as (keyof typeof warningNames)[]).every(code => isProportion(data.warnings.codes[code])) &&
    data.quality_stability.length === 9 && data.quality_stability.every(cell => isProportion(cell?.wafers)) &&
    targets.every(target => {
      const metrics = data.paired[target]
      return metrics && [metrics.mae, metrics.rmse, metrics.mape_percent, metrics.bias].every(isMetric) &&
        data.trends.buckets.every(bucket => typeof bucket?.start === 'string' && bucket[target]?.paired_metrics &&
          [bucket[target].predicted_mean, bucket[target].measured_mean,
            bucket[target].paired_predicted_mean, bucket[target].paired_measured_mean].every(isMetric)) &&
        Array.isArray(data.investigation[target]?.items) &&
        data.investigation[target].items.every(item => typeof item?.wafer_id === 'string' &&
          (item.warning_codes === null || Array.isArray(item.warning_codes)))
    })
}

export async function loadQuality(query: string, token: string, signal: AbortSignal) {
  const data = await apiRequest<QualityResponse>('/api/v1/analytics/quality?' + query, { token, signal })
  if (!data.filters || !matches(data.filters, query) || data.cohort?.output_scale !== 'dataset_units' ||
      !data.coverage || !data.recorded_quality || !data.recorded_stability || !data.warnings || !data.paired ||
      !Array.isArray(data.quality_stability) || !Array.isArray(data.trends?.buckets) ||
      !Array.isArray(data.model_versions?.versions) || !data.investigation || !canRenderQuality(data)) throw invalidResponse()
  return data
}

export async function loadComposition(query: string, token: string, signal: AbortSignal) {
  const data = await apiRequest<OverviewResponse>('/api/v1/analytics/overview' + (query ? '?' + query : ''), { token, signal })
  if (!data.filters || !matches(data.filters, query) || !data.ingestion_sources || !isCount(data.cohort?.wafer_count) ||
      ![...channels, 'other' as const].every(channel => isCount(data.ingestion_sources[channel]))) {
    throw invalidResponse()
  }
  return data
}
