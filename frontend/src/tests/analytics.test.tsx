import { execFileSync } from 'node:child_process'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import Analytics from '../features/analytics/Analytics'
import archive from '../features/analytics/evidence-1.0.0.json'
import { readAnalyticsModel } from '../features/analytics/model'
import { numberText } from '../features/analytics/visuals'
import { analyticsModel as model } from './analyticsFixture'
import { envelope } from './fixtures'

const authorized = (request: (token: string) => Promise<unknown>) => request('test-token')
vi.mock('../features/auth/useAuth', () => ({ useAuth: () => ({ authorized }) }))
function open(section: string, data: unknown = model) {
  const fetch = vi.fn().mockResolvedValue(Response.json(data))
  vi.stubGlobal('fetch', fetch)
  render(<MemoryRouter initialEntries={['/app/models?section=' + section]}><Analytics /></MemoryRouter>)
  return fetch
}

it('regenerates the complete allowlisted projection from its authoritative sources', () => {
  execFileSync(process.execPath, ['scripts/model-evidence.mjs', '--check'])
})
it('formats tiny signed errors and percentage points without changing their scale', () => {
  expect(numberText(6.615650541186738e-6, false, false, true)).toBe('+6.616e-6')
  expect(numberText(.8362032646051081, false, true)).toBe('0.8362%')
  expect(numberText(.8362032646051081, true, true)).toBe('0.8362032646051081%')
})
it('reads the protected model response and navigates to the selected target', async () => {
  const fetch = open('overview')
  const link = await screen.findByRole('link', { name: /Mean resistance.*Inspect performance/ })
  expect(new Headers(fetch.mock.calls[0]![1].headers).get('Authorization')).toBe('Bearer test-token')
  expect(String(fetch.mock.calls[0]![0])).toMatch(/\/api\/v1\/models\/current$/)
  await userEvent.click(link)
  expect(screen.getByLabelText('Target')).toHaveValue('mean_resistance')
  expect(screen.getByText('2.000e-5', { selector: 'dd' })).toBeVisible()
  expect(fetch).toHaveBeenCalledTimes(1)
})
it('separates the prespecified reference, alternatives and fixed-model intervals', async () => {
  open('performance')
  await screen.findByText('37.5000%', { exact: false })
  expect(screen.getByText('0.75', { selector: 'strong' })).toBeVisible()
  expect(screen.getAllByText('Supplementary · v1.0.0')).toHaveLength(2)
  await userEvent.click(screen.getByLabelText('Show exact values'))
  expect(screen.getByText(String(archive.targets.mean_thickness.paired.lower) + '%')).toBeVisible()
  await userEvent.click(screen.getByText('Aggregate metric intervals from the loaded bundle'))
  const table = screen.getByRole('table', { name: 'Aggregate bootstrap intervals' })
  expect(within(table).getAllByRole('row')).toHaveLength(2)
  expect(within(table).getByText('1.1')).toBeVisible()
})
it('ranks unsigned global magnitudes and supports target, scale and feature-count changes', async () => {
  open('attribution')
  await screen.findByText('SYNTHETIC_APC_1')
  expect(screen.getByText(/100 observations.*eligible combined development/)).toBeVisible()
  expect(screen.getByText(/before taking absolute values/)).toBeVisible()
  await userEvent.selectOptions(screen.getByLabelText('Features shown'), '2')
  expect(screen.queryByText('SYNTHETIC_APC_3')).toBeNull()
  await userEvent.selectOptions(screen.getByLabelText('Target'), 'mean_resistance')
  await userEvent.selectOptions(screen.getByLabelText('Importance scale'), 'absolute')
  expect(screen.getByText('1.000e-5', { selector: '.ma-value' })).toBeVisible()
})
it('shows saved target-specific settings', async () => {
  open('configuration')
  expect(await screen.findByText('157 features')).toBeVisible()
  await userEvent.selectOptions(screen.getByLabelText('Target'), 'mean_resistance')
  expect(screen.getByText('173 features')).toBeVisible()
  expect(screen.getByText('837')).toBeVisible()
})
it('does not attribute archived settings to a different loaded version', async () => {
  open('configuration', { ...model, model_version: '2.0.0' })
  await screen.findByText(/Loaded version 2.0.0 differs/)
  expect(screen.queryByText('Configured hyperparameters')).toBeNull()
  await userEvent.click(screen.getByRole('link', { name: 'Experiments' }))
  expect(screen.getByText(/Development history for version 1.0.0/)).toBeVisible()
})
it('marks unrepresented groups as unavailable and retains genuine small subgroup counts', async () => {
  open('errors')
  await userEvent.selectOptions(screen.getByLabelText('Group observations by'), 'Property-Specific Measured Quality')
  expect(screen.getByRole('row', { name: /bad 0 Unavailable Unavailable Unrepresented/ })).toBeVisible()
  await userEvent.selectOptions(screen.getByLabelText('Target'), 'mean_resistance')
  expect(screen.getByRole('row', { name: /bad 5 .*Small group/ })).toBeVisible()
})
it('keeps historical methodology available through a failed model read and retry', async () => {
  let release!: (r: Response) => void
  const fetch = vi.fn().mockImplementationOnce(() => new Promise<Response>(r => { release = r }))
    .mockResolvedValueOnce(Response.json(model))
  vi.stubGlobal('fetch', fetch)
  render(<MemoryRouter initialEntries={['/app/models?section=methodology']}><Analytics /></MemoryRouter>)
  expect(screen.getByText('Loading model information')).toBeVisible()
  release(Response.json(envelope('model_unavailable', 'Trusted model unavailable'), { status: 503 }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Historical research for v1.0.0')
  expect(screen.getByRole('table', { name: /chronological outer-fold/ })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Model service available · v1.0.0')).toBeVisible()
})
it('handles a model response with no targets or intervals', async () => {
  open('overview', { ...model, targets: [], target_configurations: {}, global_explainability: null,
    final_evaluation: { ...model.final_evaluation, metrics: {}, reference_baselines: {}, bootstrap: null } })
  expect(await screen.findByText('No prediction targets reported by the model service.')).toBeVisible()
})
it('handles a missing attribution summary', async () => {
  open('attribution', { ...model, global_explainability: null })
  expect(await screen.findByText('Global attribution unavailable for this target.')).toBeVisible()
})
it('separates an absent live bootstrap summary from the recorded paired estimate', async () => {
  open('performance', { ...model, final_evaluation: { ...model.final_evaluation, bootstrap: null } })
  expect(await screen.findByText('Aggregate metric intervals unavailable for this target.')).toBeVisible()
  expect(screen.getByText('Paired MAE improvement')).toBeVisible()
  expect(screen.getByText(/Version 1.0.0 research · 95% percentile interval/)).toBeVisible()
})
it('rejects incompatible partitions and corrupt numerical fields', async () => {
  for (const evaluation of [{ ...model.final_evaluation, partition: 'validation' },
    { ...model.final_evaluation, metrics: {} }]) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...model, final_evaluation: evaluation })))
    await expect(readAnalyticsModel('test-token', new AbortController().signal)).rejects.toThrow('incompatible evidence')
  }
})
