import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { AuthContext } from '../features/auth/session'
import Registry from '../features/explorer/Registry'
import Investigation from '../features/explorer/Investigation'
import { historicalReference, prepareMeasurement } from '../features/explorer/measurement'
import { detail, explanation, measured, schema } from './explorerFixtures'
import { envelope, token, user, wafers } from './fixtures'

const request = vi.fn<typeof fetch>()
const auth = { user, expired: false, signOut: vi.fn(), signIn: vi.fn(), authorized: <T,>(f: (t: string) => Promise<T>) => f(token.access_token) }
const path = '/app/wafers/' + detail.id
function open(at: string) {
  render(<AuthContext.Provider value={{ ...auth, user: { ...user } }}><MemoryRouter initialEntries={[at]}><Routes>
    <Route path="/app/wafers" element={<Registry />} /><Route path="/app/wafers/:waferId" element={<Investigation />} />
  </Routes></MemoryRouter></AuthContext.Provider>)
  return userEvent.setup()
}
beforeEach(() => {
  request.mockReset()
  vi.stubGlobal('fetch', request)
})

it('sends server filters and UTC-free bounds, resets the offset and ignores late pages', async () => {
  let resolve!: (r: Response) => void
  request.mockImplementationOnce(() => new Promise(r => { resolve = r }))
  request.mockImplementation(async () => Response.json({ ...wafers, total: 0, offset: 0, limit: 10, items: [] }))
  const u = open('/app/wafers?offset=10&limit=10')
  expect(screen.getByText('Loading wafer records')).toBeVisible()
  const input = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
  input('Equipment', 'equipment_test')
  input('Ingestion job', detail.job_id)
  input('Processing start from', '2024-01-01T00:00')
  input('Processing start before', '2024-01-02T00:00')
  await u.click(screen.getByRole('button', { name: 'Apply filters' }))
  await screen.findByText('0 shown of 0 wafers')
  const [url, opts] = request.mock.calls.find(([input]) => String(input).includes('equipment=equipment_test'))!
  expect(Object.fromEntries(new URL(String(url)).searchParams)).toEqual({ limit: '10', offset: '0', equipment: 'equipment_test', job_id: detail.job_id,
    runstart_from: '2024-01-01T00:00:00', runstart_before: '2024-01-02T00:00:00' })
  expect(new Headers(opts?.headers).get('Authorization')).toBe('Bearer ' + token.access_token)
  await act(async () => resolve(Response.json(wafers)))
  expect(screen.queryByRole('table')).toBeNull()
  await u.click(screen.getByRole('button', { name: 'Reset filters' }))
  expect(new URL(String(request.mock.lastCall![0])).search).toBe('?limit=25&offset=0')
  expect(screen.getByLabelText('Equipment')).toHaveValue('')
})

it('retains backend microseconds when reapplying URL-backed manufacturing bounds', async () => {
  const precise = '2024-01-01T00:00:00.000001'
  request.mockImplementation(async () => Response.json(wafers))
  const u = open('/app/wafers?runstart_from=' + precise)
  expect(screen.getByLabelText('Processing start from')).toHaveValue(precise)
  await u.click(screen.getByRole('button', { name: 'Apply filters' }))
  expect(new URL(String(request.mock.calls.filter(([input]) => new URL(String(input)).pathname === '/api/v1/wafers').at(-1)![0])).searchParams.get('runstart_from')).toBe(precise)
})
it('retries a failed registry read and uses backend counts and navigation', async () => {
  request.mockResolvedValueOnce(Response.json(envelope('database_unavailable', 'Database unavailable'), { status: 503 }))
  request.mockImplementation(async () => Response.json({ ...wafers, limit: 10 }))
  const u = open('/app/wafers?limit=10')
  expect(await screen.findByRole('alert')).toHaveTextContent('Database unavailable')
  await u.click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByText('1–3 of 27 wafers')
  expect(screen.getByRole('link', { name: /TEST-WAFER-01/ })).toHaveAttribute('href', path)
  await u.click(screen.getByRole('button', { name: 'Next' }))
  expect(new URL(String(request.mock.lastCall![0])).searchParams.get('offset')).toBe('10')
})

it('preserves stored metadata, original numeric precision, nulls and latest-first history', async () => {
  request.mockImplementation(async url => Response.json(String(url).endsWith('/schema') ? schema : detail))
  const u = open(path)
  await screen.findByRole('heading', { name: detail.source_wafer_id! })
  for (const value of [detail.source_record_key, detail.id, detail.machine!, detail.bat_id!, detail.job_id]) {
    expect(screen.getAllByText(value, { exact: true })[0]).toBeVisible()
  }
  await u.click(screen.getByText('2026-11-25', { exact: true }))
  expect(screen.getByText(detail.created_at, { exact: true })).toBeVisible()
  await u.click(screen.getByText(/Processing start · exact timestamp/).closest('summary')!)
  expect(screen.getByText(detail.runstart!, { exact: true })).toBeVisible()
  await u.click(screen.getByRole('link', { name: 'Process inputs' }))
  expect(screen.getByText('109', { exact: true })).toBeVisible()
  await u.type(screen.getByRole('searchbox'), schema.apc_features[1]!)
  expect(screen.getByText('null · missing')).toBeVisible()
  expect(screen.queryAllByRole('textbox')).toHaveLength(0)
  await u.click(screen.getByRole('link', { name: 'Prediction history' }))
  const latest = screen.getByRole('heading', { name: 'Latest persisted prediction' }).closest('article')!
  expect(within(latest).getByText(detail.prediction_history[0]!.id)).toBeVisible()
  expect(screen.getByText('synthetic-previous')).toBeVisible()
})

it('keeps all stored inputs inspectable when schema retrieval fails', async () => {
  request.mockResolvedValueOnce(Response.json(detail)).mockResolvedValueOnce(Response.json(envelope('model_unavailable', 'Trusted model unavailable'), { status: 503 }))
  const u = open(path + '?section=inputs')
  expect(await screen.findByRole('alert')).toHaveTextContent('Showing stored inputs')
  await u.type(screen.getByRole('searchbox'), schema.apc_features[0]!)
  expect(screen.getByText('0.125', { exact: true })).toBeVisible()
})

it('shows legacy provenance and preserves null percentage errors on an otherwise paired target', async () => {
  const stored = measured()
  stored.measurements[0]!.provenance = { source: 'legacy-test-observation', trace: { instrument: 'test-07' } }
  stored.measurement_comparisons[0]!.mean_thickness!.absolute_percentage_error = null
  request.mockResolvedValueOnce(Response.json(stored))
  open(path + '?section=measurements')
  expect(await screen.findByText('legacy-test-observation')).toBeVisible()
  expect(screen.getByText('{"instrument":"test-07"}')).toBeVisible()
  const row = screen.getByRole('row', { name: /Mean thickness/ })
  expect(within(row).getByText('Unavailable')).toBeVisible()
  expect(within(row).getByText('149.500000')).toBeVisible()
})

it('handles no predictions, no measurements and unpaired measurements without zero errors', async () => {
  const stored = measured()
  request.mockImplementation(async () => Response.json({ ...stored, prediction_history: [], measurement_comparisons: [{ ...stored.measurement_comparisons[0],
    prediction_id: null, model_version: null, mean_thickness: null, mean_resistance: null }] }))
  const u = open(path + '?section=explanation')
  await screen.findByText('No persisted prediction to explain.')
  expect(request).toHaveBeenCalledTimes(1)
  await u.click(screen.getByRole('link', { name: 'Measurements' }))
  const row = screen.getByRole('row', { name: /Mean thickness/ })
  expect(within(row).getAllByText('Unavailable')).toHaveLength(4)
  expect(within(row).getByText('149.500000')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Review attachment' })).toBeNull()
})

it.each([
  [409, 'model_version_mismatch', 'Stored prediction requires a different model version'],
  [409, 'prediction_unavailable', 'Wafer has no stored prediction'],
  [503, 'model_busy', 'Inference capacity is in use'],
  [503, 'model_unavailable', 'Trusted model unavailable'],
  [422, 'validation_error', 'Request validation failed'],
  [500, 'explanation_invalid', 'A consistent explanation could not be generated'],
])('keeps evidence available after explanation failure %s %s', async (status, code, message) => {
  request.mockResolvedValueOnce(Response.json(detail)).mockResolvedValueOnce(Response.json(envelope(String(code), String(message)), { status: Number(status) }))
    .mockResolvedValueOnce(Response.json(explanation(10)))
  const u = open(path + '?section=explanation')
  expect(await screen.findByRole('alert')).toHaveTextContent(String(message))
  await u.click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByText('Exact baseline and reconstruction values')
  expect(request.mock.calls.every(([, opts]) => opts?.method === 'GET')).toBe(true)
})

it.each(['0', '-1', 'NaN', 'Infinity', '1e309', '0x01', '1.2.3', ''])('rejects invalid or missing measured target %j', value => {
  expect(() => prepareMeasurement(value, '', 'manual', 'test', '', '', null)).toThrow()
})
it('validates complete and both partial forms, provenance restrictions and event timezone', () => {
  const historical = (id: string, ref: string) => prepareMeasurement('1.3', '.0002', 'infineon_alcu', ref, id, '', detail.source_wafer_id)
  expect(historical(detail.source_wafer_id!, historicalReference).measured_mean_resistance).toBe(.0002)
  expect(() => historical('different', historicalReference)).toThrow('exact')
  expect(() => historical(detail.source_wafer_id!, 'other')).toThrow('filename')
  for (const reference of ['', 'a b', '-invalid', 'a'.repeat(129)]) expect(() => prepareMeasurement('1', '', 'manual', reference, '', '', null)).toThrow()
  expect(prepareMeasurement('', '2e-4', 'manual', 'M-1', '', '', null).measured_mean_thickness).toBeNull()
  expect(prepareMeasurement('1', '', 'manual', 'M-1', '', '2024-03-04T02:01:00+05:30', null).measured_mean_resistance).toBeNull()
  expect(() => prepareMeasurement('1', '', 'manual', 'M-1', '', '2024-03-04T02:01:00', null)).toThrow('timezone')
})

async function review() {
  const u = open(path + '?section=measurements')
  await u.type(await screen.findByLabelText('Measured mean thickness'), '149.5')
  await u.selectOptions(screen.getByLabelText('Source type'), 'infineon_alcu')
  await u.click(screen.getByRole('button', { name: 'Review attachment' }))
  expect(screen.getByText(/A target left blank cannot be added later/)).toBeVisible()
  expect(request).toHaveBeenCalledTimes(1)
  return u
}

it('confirms a partial attachment once, retains its key and immutable payload on uncertain retry, and rereads the comparison', async () => {
  let fail!: (r: Response) => void
  request.mockResolvedValueOnce(Response.json(detail)).mockImplementationOnce(() => new Promise(r => { fail = r }))
    .mockResolvedValueOnce(Response.json({ id: 'test-measurement', wafer_id: detail.id }))
    .mockResolvedValueOnce(Response.json(measured({ measured_mean_thickness: 149.5, measured_mean_resistance: null,
      provenance: { source_type: 'infineon_alcu', source_reference: historicalReference, source_wafer_id: detail.source_wafer_id, measured_at: null } })))
  const u = await review()
  await u.dblClick(screen.getByRole('button', { name: 'Confirm and attach' }))
  expect(request).toHaveBeenCalledTimes(2)
  await act(async () => fail(Response.json(envelope('database_unavailable', 'Database unavailable'), { status: 503 })))
  await u.click(screen.getByRole('button', { name: 'Retry previous submission' }))
  const table = await screen.findByRole('table', { name: /Physical measurement comparison/ })
  const first = request.mock.calls[1]![1]!
  const next = request.mock.calls[2]![1]!
  const key = new Headers(first.headers).get('Idempotency-Key')
  expect(key).toBeTruthy()
  expect(new Headers(next.headers).get('Idempotency-Key')).toBe(key)
  expect(next.body).toBe(first.body)
  expect(JSON.parse(String(first.body))).toMatchObject({ measured_mean_thickness: 149.5, measured_mean_resistance: null,
    provenance: { source_type: 'infineon_alcu', source_reference: historicalReference, source_wafer_id: detail.source_wafer_id } })
  expect(within(table).getByText('-0.7', { exact: true })).toBeVisible()
  await u.click(screen.getByRole('checkbox', { name: /show exact measurement/i }))
  expect(within(table).getByText(String(149.5 - 150.2))).toBeVisible()
  expect(within(table).getAllByText('Unavailable')).toHaveLength(4)
  expect(request).toHaveBeenCalledTimes(4)
})

it('retains an uncertain attempt after a detail reread and allocates a fresh key after explicit discard', async () => {
  const uncertain = () => Response.json(envelope('database_unavailable', 'Database unavailable'), { status: 503 })
  request.mockResolvedValueOnce(Response.json(detail)).mockResolvedValueOnce(uncertain()).mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(uncertain()).mockResolvedValueOnce(uncertain())
  const u = await review()
  await u.click(screen.getByRole('button', { name: 'Confirm and attach' }))
  await u.click(await screen.findByRole('button', { name: 'Check stored wafer record' }))
  await u.click(await screen.findByRole('button', { name: 'Retry previous submission' }))
  const first = request.mock.calls[1]![1]!
  const retry = request.mock.calls[3]![1]!
  expect(first.body).toBe(retry.body)
  expect(first.headers).toEqual(retry.headers)
  await u.click(await screen.findByRole('button', { name: 'Discard retry' }))
  await u.type(screen.getByLabelText('Measured mean resistance'), '.002')
  await u.type(screen.getByLabelText('Source reference'), 'manual-reference')
  await u.click(screen.getByRole('button', { name: 'Review attachment' }))
  await u.click(screen.getByRole('button', { name: 'Confirm and attach' }))
  const fresh = request.mock.calls[4]![1]!
  expect(fresh.body).not.toBe(first.body)
  expect(new Headers(fresh.headers).get('Idempotency-Key')).not.toBe(new Headers(first.headers).get('Idempotency-Key'))
})

it.each([[409, 'measurement_conflict'], [422, 'measurement_source_mismatch'], [422, 'validation_error']])('surfaces rejected write %s %s without automatic retry', async (status, code) => {
  request.mockResolvedValueOnce(Response.json(detail)).mockResolvedValueOnce(Response.json(envelope(String(code), 'Attachment rejected'), { status: Number(status) }))
  const u = await review()
  await u.click(screen.getByRole('button', { name: 'Confirm and attach' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Attachment rejected')
  expect(screen.getByText('Backend response · ' + code)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Retry previous submission' })).toBeNull()
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
})
