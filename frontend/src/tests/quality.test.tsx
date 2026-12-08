import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { AuthContext } from '../features/auth/session'
import Investigation from '../features/explorer/Investigation'
import Quality from '../features/quality/Quality'
import { filterQuery } from '../features/quality/filters'
import { detail } from './explorerFixtures'
import { envelope, token, user } from './fixtures'
import { analyticsFixtures, qualityReceipt } from './qualityFixtures'

const request = vi.fn<typeof fetch>()
const waferPath = '/app/wafers/' + detail.id
const evidencePath = waferPath + '?section=quality'
const fail = (status: number, code: string) => Response.json(envelope(code, code), { status })

function RouterControls() {
  const location = useLocation()
  const navigate = useNavigate()
  return <><output aria-label="Current URL">{location.pathname + location.search}</output>
    <button onClick={() => navigate(-1)}>Browser back</button></>
}

function open(path: string) {
  const auth = { user: { ...user }, expired: false, signOut: vi.fn(), signIn: vi.fn(),
    authorized: <T,>(action: (value: string) => Promise<T>) => action(token.access_token) }
  render(<AuthContext.Provider value={auth}><MemoryRouter initialEntries={[path]}><RouterControls /><Routes>
    <Route path="/app/quality" element={<Quality />} /><Route path="/app/wafers/:waferId" element={<Investigation />} />
  </Routes></MemoryRouter></AuthContext.Provider>)
  return userEvent.setup()
}

function response(input: Parameters<typeof fetch>[0]) {
  const url = new URL(String(input))
  if (url.pathname === '/api/v1/wafers/' + detail.id) return Response.json(detail)
  const total = url.searchParams.get('equipment') === 'absent' ? 0 : 4
  const data = analyticsFixtures(url.searchParams, total)
  if (url.pathname === '/api/v1/analytics/quality') return Response.json(data.quality)
  if (url.pathname === '/api/v1/analytics/overview') return Response.json(data.overview)
  throw new Error('Unexpected synthetic request ' + url.pathname)
}

beforeEach(() => {
  request.mockReset()
  request.mockImplementation(async input => response(input))
  vi.stubGlobal('fetch', request)
})

it('reads authorized persisted evidence and preserves the coverage, label, stability and warning denominators', async () => {
  open('/app/quality')
  expect(screen.getByText('Loading quality evidence')).toBeVisible()
  await screen.findByText('Total recorded wafers')
  expect(request.mock.calls).toHaveLength(2)
  for (const [, options] of request.mock.calls) {
    expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer ' + token.access_token)
    expect(options?.method).toBe('GET')
  }
  const distribution = within(screen.getByRole('table', { name: 'Recorded quality labels and coverage' }))
  const good = within(distribution.getByRole('row', { name: /Thickness quality/ }))
  expect(good.getByText('1 / 1 · 100.0000%')).toBeVisible()
  expect(good.getByText('0 / 1 · 0.0000%')).toBeVisible()
  expect(good.getByText('1 / 4 · 25.0000%')).toBeVisible()
  expect(distribution.getByRole('row', { name: /Resistance quality/ })).toHaveTextContent('0 / 0 · Unavailable')
  const crossTab = within(screen.getByRole('table', { name: 'Overall quality by recorded stability' }))
  expect(crossTab.getByRole('row', { name: /^good/ }).children[2]).toHaveTextContent('1 / 4 · 25.0000%')
  expect(screen.getByText('Unstable / known').nextElementSibling).toHaveTextContent('1 / 1 · 100.0000%')
  const warnings = within(screen.getByRole('table', { name: 'Warning codes among available warning records' }))
  expect(warnings.getAllByText('2 / 4 · 50.0000%')).toHaveLength(2)
  expect(screen.getByText(/a wafer can carry several codes/i)).toBeVisible()
  expect(screen.getByText(/its own evidence snapshot/)).toBeVisible()
})

it('shows zero errors, percentage MAPE, mixed versions, matched means, bounded references and exact values', async () => {
  const interaction = open('/app/quality?investigation_limit=1')
  await screen.findByText('Mixed model versions contributed to these pairs.', { exact: false })
  expect(screen.getByText('MAPE').nextElementSibling).toHaveTextContent(/^0\.0000%$/)
  expect(screen.getByText('MAE').nextElementSibling).toHaveTextContent(/^0$/)
  expect(screen.getByText('Contributing versions').nextElementSibling).toHaveTextContent('synthetic-a, synthetic-b')
  expect(screen.getByText('Omitted pairs').nextElementSibling).toHaveTextContent(/^1$/)
  expect(screen.getByRole('link', { name: detail.source_wafer_id! })).toHaveAttribute('href', waferPath)
  expect(screen.getByRole('img', { name: /2026-01-01 · Matched measured mean · Unavailable/ })).toBeVisible()
  expect(screen.getByRole('img', { name: /2026-02-01 · Matched predicted mean · 23/ })).toBeVisible()
  await interaction.click(screen.getByText('View manufacturing trend data'))
  const data = screen.getByRole('table', { name: 'Manufacturing trend values by bucket' })
  const row = within(data).getByRole('row', { name: /2026-02-01/ })
  expect(row.children[4]).toHaveTextContent(/^99$/)
  expect(row.children[7]).toHaveTextContent(/^2$/)
  expect(row.children[8]).toHaveTextContent(/^23$/)
  await interaction.selectOptions(screen.getByLabelText('Target'), 'mean_resistance')
  expect(screen.getByText('MAPE').nextElementSibling).toHaveTextContent(/^1\.2346%$/)
  expect(screen.getByText('MAE').nextElementSibling).toHaveTextContent('2.500e-6')
  await interaction.click(screen.getByLabelText('Show exact values'))
  expect(screen.getByText('MAPE').nextElementSibling).toHaveTextContent(/^1\.234567%$/)
  expect(screen.getByText('Signed bias').nextElementSibling).toHaveTextContent(/^-0\.000001$/)
  expect(request).toHaveBeenCalledTimes(2)
})

it('applies shareable filters, cancels slow reads and withholds old evidence on refresh', async () => {
  let resolveInitial!: (value: Response) => void
  let resolveRefresh!: (value: Response) => void
  let firstSignal: AbortSignal | undefined
  request.mockImplementation(async (input, options) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/quality') && !url.searchParams.has('equipment')) {
      firstSignal = options?.signal ?? undefined
      return new Promise(resolve => { resolveInitial = resolve })
    }
    return response(input)
  })
  const interaction = open('/app/quality')
  expect(screen.getByText('Loading quality evidence')).toBeVisible()
  fireEvent.change(screen.getByLabelText('Equipment'), { target: { value: 'absent' } })
  fireEvent.change(screen.getByLabelText('Model version'), { target: { value: '1.0.0+owner' } })
  fireEvent.change(screen.getByLabelText('Runstart from (inclusive)'), { target: { value: '2021-08-08T09:53' } })
  fireEvent.change(screen.getByLabelText('Runstart before (exclusive)'), { target: { value: '2021-08-09T09:53:00.000001' } })
  await interaction.selectOptions(screen.getByLabelText('Ingestion channel'), 'upload')
  await interaction.selectOptions(screen.getByLabelText('Trend grouping'), 'week')
  await interaction.click(screen.getByRole('button', { name: 'Apply filters' }))
  expect(await screen.findByText('No recorded wafers match these filters.')).toBeVisible()
  expect(firstSignal?.aborted).toBe(true)
  expect(screen.getByText('MAE').nextElementSibling).toHaveTextContent('Unavailable')
  expect(screen.getByLabelText('Current URL')).toHaveTextContent('model_version=1.0.0%2Bowner')
  const call = request.mock.calls.find(([input]) => String(input).includes('quality?equipment=absent'))!
  expect(Object.fromEntries(new URL(String(call[0])).searchParams)).toEqual({
    equipment: 'absent', model_version: '1.0.0+owner', ingestion_source: 'upload', trend_interval: 'week',
    runstart_from: '2021-08-08T09:53:00', runstart_before: '2021-08-09T09:53:00.000001', trend_limit: '24', investigation_limit: '10',
  })
  await act(async () => resolveInitial(Response.json(analyticsFixtures().quality)))
  expect(screen.getByText('No recorded wafers match these filters.')).toBeVisible()
  request.mockImplementation(async input => String(input).includes('analytics/quality') ?
    new Promise(resolve => { resolveRefresh = resolve }) : response(input))
  await interaction.click(screen.getByRole('button', { name: 'Refresh evidence' }))
  expect(screen.getByText('Loading quality evidence')).toBeVisible()
  expect(screen.queryByText('Total recorded wafers')).toBeNull()
  await act(async () => resolveRefresh(response(call[0])))
  expect(await screen.findByText('No recorded wafers match these filters.')).toBeVisible()
  request.mockImplementation(async input => response(input))
  await interaction.click(screen.getByRole('button', { name: 'Reset filters' }))
  await screen.findByText('Total recorded wafers')
  expect(screen.getByLabelText('Equipment')).toHaveValue('')
  expect(screen.getByLabelText('Current URL')).toHaveTextContent(/^\/app\/quality$/)
  await interaction.click(screen.getByRole('button', { name: 'Browser back' }))
  expect(await screen.findByText('No recorded wafers match these filters.')).toBeVisible()
  expect(screen.getByLabelText('Equipment')).toHaveValue('absent')
})

it.each([
  ['runstart_from=2021-02-29T00:00:00', /valid source-clock/],
  ['runstart_from=2024-02-29T00:00:00Z', /without a timezone/],
  ['runstart_from=2024-02-29T12:00&runstart_before=2024-02-29T12:00:00.000000', /exclusive end/],
  ['ingestion_source=measurement', /supported ingestion/],
  ['model_version=%2Fpath', /model identifier/],
  ['trend_limit=61', /1 to 60/],
  ['investigation_limit=-1', /0 to 50/],
  ['equipment=a&equipment=b', /only once/],
])('rejects invalid query %s', (query, message) => {
  expect(() => filterQuery(new URLSearchParams(query))).toThrow(message)
})

it.each([
  [503, 'database_unavailable', /analytics database is unavailable/],
  [422, 'validation_error', /server rejected the selected filters/],
  [500, 'unexpected_failure', /unexpected_failure/],
])('recovers from quality HTTP %s without substituting overview evidence', async (status, code, message) => {
  request.mockImplementation(async input => String(input).includes('analytics/quality') ? fail(status, code) : response(input))
  const interaction = open('/app/quality')
  expect(await screen.findByRole('alert')).toHaveTextContent(message)
  expect(screen.queryByText('Total recorded wafers')).toBeNull()
  request.mockImplementation(async input => response(input))
  await interaction.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Total recorded wafers')).toBeVisible()
})

it('keeps quality evidence usable when the independent overview request fails', async () => {
  request.mockImplementation(async input => String(input).includes('analytics/overview') ?
    fail(503, 'database_unavailable') : response(input))
  const interaction = open('/app/quality')
  expect(await screen.findByRole('alert')).toHaveTextContent('Channel composition unavailable.')
  expect(screen.getByRole('heading', { name: 'Operational prediction performance' })).toBeVisible()
  request.mockImplementation(async input => response(input))
  await interaction.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText(/4 wafers in the channel snapshot/)).toBeVisible()
  expect(request.mock.calls.filter(([input]) => String(input).includes('analytics/quality'))).toHaveLength(1)
})

it('shows older trend omissions and eligible pairs even with all investigation references hidden', async () => {
  open('/app/quality?trend_limit=1&investigation_limit=0')
  expect(await screen.findByText(/Dated buckets shown 1 \/ 2 · Older buckets omitted 1 · Wafers in omitted buckets 1/)).toBeVisible()
  expect(screen.getByText('Omitted pairs').nextElementSibling).toHaveTextContent(/^2$/)
  expect(screen.getByText('Increase the investigation limit to see references.')).toBeVisible()
  expect(screen.queryByRole('link', { name: detail.source_wafer_id! })).toBeNull()
})

it('reports an unexpected detailed response when required persisted evidence is missing', async () => {
  request.mockImplementation(async input => String(input).includes('analytics/quality') ?
    Response.json({ ...analyticsFixtures().quality, recorded_quality: {} }) : response(input))
  open('/app/quality')
  expect(await screen.findByRole('alert')).toHaveTextContent('The backend returned unexpected analytics evidence.')
  expect(screen.queryByText('Total recorded wafers')).toBeNull()
})

it('renders an immutable receipt with observed fields and separate timestamps and identifiers', async () => {
  request.mockResolvedValue(Response.json({ ...detail, quality_observation: qualityReceipt }))
  const interaction = open(evidencePath)
  await screen.findByRole('heading', { name: 'Recorded quality evidence' })
  expect(screen.getByText('Resistance quality').nextElementSibling).toHaveTextContent('Unavailable')
  expect(screen.getByText('Resistivity quality').nextElementSibling).toHaveTextContent('bad')
  expect(screen.getByText('Recorded stability').nextElementSibling).toHaveTextContent('unstable')
  expect(screen.getByText('synthetic-observation-01')).toBeVisible()
  expect(screen.getByText(/Observation timestamp · exact timestamp/)).toBeInTheDocument()
  expect(screen.getByText(/Application receipt timestamp · exact timestamp/)).toBeInTheDocument()
  await interaction.click(screen.getByText('Quality receipt identifiers'))
  expect(screen.getByText(qualityReceipt.id)).toBeVisible()
  expect(screen.getByText(qualityReceipt.job_id)).toBeVisible()
  expect(screen.queryByRole('button', { name: /attach quality/i })).toBeNull()
})

it('requires explicit historical provenance and reviews the original identity without an event timestamp', async () => {
  const sourceId = 'VSYNTH0001'
  request.mockResolvedValue(Response.json({
    ...detail, source_wafer_id: sourceId, source_record_key: 'source:' + JSON.stringify(['infineon-alcu', sourceId]),
  }))
  const interaction = open(evidencePath)
  const evidence = within(await screen.findByRole('region', { name: 'Quality evidence' }))
  const provenance = evidence.getByLabelText('Source type')
  expect(provenance).toHaveValue('manual')
  await interaction.selectOptions(provenance, 'infineon_alcu')
  expect(evidence.getByLabelText('Source reference')).toHaveValue('apc_spc_AlCu_inputs_outputs.csv')
  expect(evidence.getByLabelText('Source wafer ID')).toHaveValue(sourceId)
  expect(evidence.queryByLabelText('Observation timestamp (optional)')).toBeNull()
  await interaction.selectOptions(evidence.getByLabelText('Resistivity quality'), 'good')
  await interaction.click(evidence.getByRole('button', { name: 'Review quality attachment' }))
  expect(evidence.getByText('Observation timestamp').nextElementSibling).toHaveTextContent('Unavailable')
  expect(request.mock.calls.every(([, options]) => options?.method === 'GET')).toBe(true)
})

it('validates provenance, requires review of a partial record, prevents duplicate POSTs, and retries the exact request', async () => {
  let complete!: (value: Response) => void
  let stored = detail
  let posts = 0
  request.mockImplementation(async (input, options) => {
    if (options?.method !== 'POST') return Response.json(stored)
    posts++
    if (posts === 1) return new Promise(resolve => { complete = resolve })
    const body = JSON.parse(String(options.body))
    stored = { ...detail, quality_observation: { ...qualityReceipt, ...body } }
    return Response.json(stored.quality_observation, { status: 200 })
  })
  const interaction = open(evidencePath)
  const review = await screen.findByRole('button', { name: 'Review quality attachment' })
  const evidence = within(screen.getByRole('region', { name: 'Quality evidence' }))
  await interaction.click(review)
  expect(screen.getByRole('alert')).toHaveTextContent('Select at least one')
  await interaction.selectOptions(screen.getByLabelText('Recorded stability'), 'unstable')
  await interaction.click(review)
  expect(screen.getByRole('alert')).toHaveTextContent('Use a source reference')
  await interaction.type(evidence.getByLabelText('Source reference'), 'synthetic-record-42')
  await interaction.type(evidence.getByLabelText('Source wafer ID (optional)'), 'wrong-wafer')
  await interaction.click(review)
  expect(screen.getByRole('alert')).toHaveTextContent('must match')
  await interaction.clear(evidence.getByLabelText('Source wafer ID (optional)'))
  await interaction.click(review)
  expect(screen.getByRole('heading', { name: 'Confirm immutable quality observation' })).toHaveFocus()
  expect(screen.getByText(/partial attachment closes the slot/)).toBeVisible()
  expect(posts).toBe(0)
  const confirm = screen.getByRole('button', { name: 'Confirm and attach quality' })
  fireEvent.click(confirm)
  fireEvent.click(confirm)
  expect(posts).toBe(1)
  expect(confirm).toBeDisabled()
  await act(async () => complete(fail(503, 'database_unavailable')))
  await interaction.click(await screen.findByRole('button', { name: 'Retry previous submission' }))
  await screen.findByRole('heading', { name: 'Recorded quality evidence' })
  const [first, second] = request.mock.calls.filter(([, options]) => options?.method === 'POST')
  expect(first![0]).toEqual(second![0])
  expect(new URL(String(first![0])).pathname).toBe('/api/v1/wafers/' + detail.id + '/quality-observation')
  expect(first![1]?.body).toBe(second![1]?.body)
  expect(JSON.parse(String(first![1]?.body))).toEqual({
    quality_thickness: null, quality_resistance: null, quality_resistivity: null, quality_overall: null, stable_state: 'unstable',
    provenance: { source_type: 'manual', source_reference: 'synthetic-record-42', source_wafer_id: null, measured_at: null },
  })
  const headers = new Headers(first![1]?.headers)
  expect(headers.get('Idempotency-Key')).toBeTruthy()
  expect(headers.get('Idempotency-Key')).toBe(new Headers(second![1]?.headers).get('Idempotency-Key'))
  expect(headers.get('Authorization')).toBe('Bearer ' + token.access_token)
  expect(request.mock.calls.filter(([, options]) => options?.method === 'GET')).toHaveLength(2)
})

it.each(['quality_conflict', 'idempotency_conflict'])('resolves %s through a fresh wafer read', async code => {
  let stored = detail
  request.mockImplementation(async (_input, options) => {
    if (options?.method !== 'POST') return Response.json(stored)
    if (code === 'quality_conflict') stored = { ...detail, quality_observation: qualityReceipt }
    return fail(409, code)
  })
  const interaction = open(evidencePath)
  await screen.findByRole('heading', { name: 'Attach recorded quality' })
  await interaction.selectOptions(screen.getByLabelText('Overall quality'), 'bad')
  await interaction.type(within(screen.getByRole('region', { name: 'Quality evidence' })).getByLabelText('Source reference'), 'synthetic-conflict')
  await interaction.click(screen.getByRole('button', { name: 'Review quality attachment' }))
  await interaction.click(screen.getByRole('button', { name: 'Confirm and attach quality' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(code)
  expect(screen.getByRole('button', { name: 'Confirm and attach quality' })).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Retry previous submission' })).toBeNull()
  await interaction.click(screen.getByRole('button', { name: 'Check stored wafer record' }))
  await waitFor(() => expect(screen.getByRole('heading', {
    name: code === 'quality_conflict' ? 'Recorded quality evidence' : 'Attach recorded quality',
  })).toBeVisible())
})
