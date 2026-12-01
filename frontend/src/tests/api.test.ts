import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiRequest, authApi, fetchReadiness, workspaceApi } from '../lib/api/client'
import { envelope, model, ready, token, wafers } from './fixtures'

const fetchMock = vi.fn<typeof fetch>()
const signal = new AbortController().signal
beforeEach(() => {
  vi.stubEnv('VITE_API_BASE_URL', '')
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockReset()
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('STRATUM API transport', () => {
  it('sends JSON credentials without cookies or bearer headers', async () => {
    fetchMock.mockResolvedValue(Response.json(token))
    const body = { email: 'test@example.test', password: 'synthetic password' }
    await expect(authApi.login(body, signal)).resolves.toEqual(token)
    const [url, request] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/\/api\/v1\/auth\/login$/)
    expect(request).toMatchObject({ method: 'POST', body: JSON.stringify(body), credentials: 'omit', redirect: 'error' })
    const headers = new Headers(request?.headers)
    expect(headers.get('Content-Type')).toBe('application/json')
    expect(headers.get('Authorization')).toBeNull()
  })

  it('uses the configured backend origin and bearer only for protected reads', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://stratum.example.test')
    fetchMock.mockResolvedValueOnce(Response.json(wafers)).mockResolvedValueOnce(Response.json(model))
    await expect(workspaceApi.wafers(token.access_token, signal)).resolves.toEqual(wafers)
    await expect(workspaceApi.model(token.access_token, signal)).resolves.toEqual(model)
    const [url, request] = fetchMock.mock.calls[0]!
    expect(String(url)).toBe('https://stratum.example.test/api/v1/wafers?limit=5&offset=0')
    expect(new Headers(request?.headers).get('Authorization')).toBe(`Bearer ${token.access_token}`)
  })

  it('rejects off-origin, non-API, and nonlocal insecure paths before sending a request', async () => {
    await expect(apiRequest('https://elsewhere.example.test/api/v1/auth/me', { token: token.access_token })).rejects.toMatchObject({ code: 'configuration_error' })
    await expect(apiRequest('/api/v1/../../external')).rejects.toMatchObject({ code: 'configuration_error' })
    vi.stubEnv('VITE_API_BASE_URL', 'http://stratum.example.test')
    await expect(apiRequest('/health/ready')).rejects.toMatchObject({ code: 'configuration_error' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lets the browser set the multipart boundary and makes a single failed write', async () => {
    const body = new FormData()
    body.append('file', new File(['synthetic'], 'input.csv'))
    fetchMock.mockResolvedValue(Response.json(envelope('bad_upload', 'Invalid input'), { status: 422 }))
    await expect(apiRequest('/api/v1/ingestion', { body, method: 'POST', signal, token: token.access_token })).rejects.toMatchObject({ status: 422, code: 'bad_upload' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, request] = fetchMock.mock.calls[0]!
    expect(request?.body).toBe(body)
    expect(new Headers(request?.headers).get('Content-Type')).toBeNull()
  })

  it('preserves structured errors and Retry-After', async () => {
    fetchMock.mockResolvedValue(Response.json(envelope('login_throttled', 'Too many login attempts'), { status: 429, headers: { 'Retry-After': '12' } }))
    await expect(authApi.login({ email: 'test@example.test', password: 'synthetic' }, signal)).rejects.toMatchObject({ status: 429, code: 'login_throttled', retryAfter: 12, details: null })
  })

  it('distinguishes unavailable transport and invalid response', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(new Response('<html>'))
    await expect(fetchReadiness(signal)).rejects.toMatchObject({ code: 'backend_unavailable' })
    await expect(fetchReadiness(signal)).rejects.toMatchObject({ code: 'invalid_response' })
  })

  it('rejects malformed wafer or model data before it goes to the workspace', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ...wafers, items: [{ id: 'missing-fields' }] }))
    fetchMock.mockResolvedValueOnce(Response.json({ model_version: '1.0.0' }))
    await expect(workspaceApi.wafers(token.access_token, signal)).rejects.toMatchObject({ code: 'invalid_response' })
    await expect(workspaceApi.model(token.access_token, signal)).rejects.toMatchObject({ code: 'invalid_response' })
  })

  it('reads true readiness and the actual not_ready details', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(ready))
    fetchMock.mockResolvedValueOnce(Response.json(envelope('not_ready', 'Application readiness checks failed', { database: true, model: false }), { status: 503 }))
    await expect(fetchReadiness(signal)).resolves.toEqual(ready)
    await expect(fetchReadiness(signal)).resolves.toEqual({ status: 'degraded', database: true, model: false })
  })

  it('forwards request cancellation without reporting an outage', async () => {
    const controller = new AbortController()
    fetchMock.mockImplementation(async (_, request) => {
      controller.abort()
      request?.signal?.throwIfAborted()
      return Response.json(ready)
    })
    await expect(fetchReadiness(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})
