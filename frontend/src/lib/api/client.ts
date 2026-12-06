import type { Credentials, CurrentModel, Readiness, Token, User, WaferPage } from './contracts'

const targets = ['mean_thickness', 'mean_resistance'] as const

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: unknown = null,
    readonly retryAfter: number | null = null,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const isCount = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const isNullableString = (value: unknown) => value === null || typeof value === 'string'
const invalidResponse = () => new ApiError(200, 'invalid_response', 'The backend returned an unexpected response.')

function validateWaferPage(page: WaferPage) {
  if (page.output_scale !== 'dataset_units' || !isCount(page.total) || !isCount(page.limit) ||
      !isCount(page.offset) || !Array.isArray(page.items)) throw invalidResponse()
  for (const item of page.items) {
    if (!item || typeof item.id !== 'string' || typeof item.created_at !== 'string' ||
        !isNullableString(item.source_wafer_id) || !isNullableString(item.equipment)) throw invalidResponse()
    if (item.latest_prediction !== null &&
        !targets.every((target) => Number.isFinite(item.latest_prediction?.predictions?.[target]))) throw invalidResponse()
  }
  return page
}

function validateCurrentModel(model: CurrentModel) {
  const evaluation = model.final_evaluation
  if (typeof model.model_version !== 'string' || model.output_scale !== 'dataset_units' ||
      evaluation?.partition !== 'reserved_chronological_final_test' || !isCount(evaluation.sample_count) ||
      !targets.every((target) => Number.isFinite(evaluation.metrics?.[target]?.mape_percent) &&
        typeof evaluation.reference_baselines?.[target]?.name === 'string' &&
        Number.isFinite(evaluation.reference_baselines?.[target]?.mae_improvement_percent))) throw invalidResponse()
  return model
}

function retryAfterSeconds(value: string | null) {
  if (!value) return null
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000)
  return Number.isFinite(seconds) ? Math.max(0, seconds) : null
}

function requestUrl(path: string) {
  const origin = window.location.origin
  const configured = import.meta.env.VITE_API_BASE_URL?.trim()
  const backend = new URL(configured || origin)
  const localHttp = backend.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(backend.hostname)
  if ((!localHttp && backend.protocol !== 'https:') ||
      backend.username || backend.password || backend.pathname !== '/' || backend.search || backend.hash) {
    throw new ApiError(0, 'configuration_error', 'Configure the API with an HTTPS origin or a local HTTP origin.')
  }
  const url = new URL(path, backend)
  if (url.origin !== backend.origin || url.hash || !/^\/(api\/v1\/|health\/)/.test(url.pathname)) {
    throw new ApiError(0, 'configuration_error', 'The API request path is invalid.')
  }
  return url
}

type RequestOptions = {
  signal?: AbortSignal
  token?: string
  timeoutMs?: number
} & ({ method: 'POST'; body: FormData | object; idempotencyKey?: string; download?: never } |
  { method?: 'GET'; body?: never; idempotencyKey?: never; download?: 'csv' })

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let url: URL
  try {
    url = requestUrl(path)
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(0, 'configuration_error', 'The API origin is invalid.')
  }

  const headers = new Headers({ Accept: options.download ? 'text/csv' : 'application/json' })
  if (options.idempotencyKey) headers.set('Idempotency-Key', options.idempotencyKey)
  if (options.token && url.pathname.startsWith('/api/v1/')) headers.set('Authorization', `Bearer ${options.token}`)
  const multipart = options.body instanceof FormData
  if (options.body && !multipart) headers.set('Content-Type', 'application/json')
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 12_000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout

  let response: Response
  let payload: unknown
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      body: multipart ? options.body as FormData : JSON.stringify(options.body),
      headers,
      signal,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
    })
    if (response.ok && options.download && response.headers.get('content-type')?.startsWith('text/csv')) {
      return await response.blob() as T
    }
    payload = await response.json().catch(() => {
      signal.throwIfAborted()
      return null
    })
  } catch (error) {
    if (options.signal?.aborted) throw error
    const message = timeout.aborted ? 'The backend took too long to respond.' : 'Could not reach the STRATUM backend.'
    throw new ApiError(0, 'backend_unavailable', message)
  }
  if (!response.ok) {
    const error = isRecord(payload) && isRecord(payload.error) ? payload.error : {}
    throw new ApiError(
      response.status,
      typeof error.code === 'string' ? error.code : 'request_failed',
      typeof error.message === 'string' ? error.message : 'The backend could not complete the request.',
      error.details,
      retryAfterSeconds(response.headers.get('Retry-After')),
    )
  }
  if (options.download || !isRecord(payload)) throw new ApiError(response.status, 'invalid_response', 'The backend returned an unexpected response.')
  return payload as T
}

export const authApi = {
  register: async (body: Credentials, signal: AbortSignal) => {
    const result = await apiRequest<{ id: string }>('/api/v1/auth/register', { method: 'POST', body, signal })
    if (typeof result.id !== 'string' || !result.id) throw invalidResponse()
    return result
  },
  login: (body: Credentials, signal: AbortSignal) =>
    apiRequest<Token>('/api/v1/auth/login', { method: 'POST', body, signal }),
  me: (token: string, signal: AbortSignal) => apiRequest<User>('/api/v1/auth/me', { token, signal }),
}

export const workspaceApi = {
  wafers: (token: string, signal: AbortSignal, query = 'limit=5&offset=0') =>
    apiRequest<WaferPage>('/api/v1/wafers?' + query, { token, signal }).then(validateWaferPage),
  model: (token: string, signal: AbortSignal) =>
    apiRequest<CurrentModel>('/api/v1/models/current', { token, signal }).then(validateCurrentModel),
}

export async function fetchReadiness(signal: AbortSignal): Promise<Readiness> {
  try {
    const result = await apiRequest<Readiness>('/health/ready', { signal })
    if (result.status === 'ready' && result.database === true && result.model === true) return result
    throw new ApiError(200, 'invalid_response', 'Readiness checks returned an unexpected response.')
  } catch (error) {
    if (error instanceof ApiError && error.status === 503 && error.code === 'not_ready' &&
        isRecord(error.details) && typeof error.details.database === 'boolean' && typeof error.details.model === 'boolean') {
      return { status: 'degraded', database: error.details.database, model: error.details.model }
    }
    throw error
  }
}
