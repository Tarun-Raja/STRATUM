import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { detail, explanation, measured, schema } from '../src/tests/explorerFixtures'
import { envelope, model, ready, token, user, wafers } from '../src/tests/fixtures'
import type { WaferDetail } from '../src/features/explorer/contracts'
import type { MeasurementPayload } from '../src/features/explorer/measurement'

const path = '/app/wafers/' + detail.id
const api = '/api/v1/wafers/' + detail.id
const errors = new WeakMap<Page, string[]>()
test.beforeEach(async ({ page }) => {
  errors.set(page, [])
  page.on('pageerror', error => errors.get(page)!.push(error.message))
  // Catch all API traffic, including unknown routes. Nothing reaches the application database.
  await page.route(/\/(api\/v1|health)\//, async route => {
    const req = route.request()
    const { pathname, searchParams } = new URL(req.url())
    if (pathname === '/health/ready') return route.fulfill({ json: ready })
    if (pathname === '/api/v1/auth/login') return route.fulfill({ json: token })
    expect(req.headers().authorization).toBe('Bearer ' + token.access_token)
    expect(req.method()).toBe('GET')
    if (pathname === '/api/v1/auth/me') return route.fulfill({ json: user })
    if (pathname === '/api/v1/models/current') return route.fulfill({ json: model })
    if (pathname === '/api/v1/models/schema') return route.fulfill({ json: schema })
    if (pathname === api) return route.fulfill({ json: measured() })
    if (pathname === api + '/explanation') return route.fulfill({ json: explanation(Number(searchParams.get('top_n'))) })
    if (pathname === '/api/v1/jobs/' + detail.job_id) return route.fulfill({ json: { id: detail.job_id, source_type: 'csv', status: 'succeeded',
      record_count: 27, succeeded_count: 27, failed_count: 0, error_summary: null } })
    if (pathname === '/api/v1/wafers') {
      const limit = Number(searchParams.get('limit'))
      const offset = Number(searchParams.get('offset'))
      let list = Array.from({ length: 27 }, (_, i) => ({ ...wafers.items[0]!, id: i ? '00000000-0000-4000-8000-' + String(i + 100).padStart(12, '0') : detail.id,
        source_wafer_id: 'TEST-WAFER-' + String(i + 1).padStart(2, '0'), machine: detail.machine, lot: detail.lot, latest_prediction: { ...detail.prediction_history[0]!, warnings: { has_warning: true, codes: ['ELEVATED_MISSINGNESS', 'EXTREME_SENSOR_VALUES'] } }, equipment: i % 3 ? 'equipment_02' : 'equipment_test' }))
      if (searchParams.has('equipment')) list = list.filter(w => w.equipment === searchParams.get('equipment'))
      return route.fulfill({ json: { items: list.slice(offset, offset + limit), total: list.length, limit, offset, output_scale: 'dataset_units' } })
    }
    errors.get(page)!.push('Unexpected fixture request ' + pathname)
    return route.abort()
  })
})
test.afterEach(({ page }) => expect(errors.get(page)).toEqual([]))

async function signIn(page: Page, dest: string) {
  await page.goto(dest)
  await expect(page).toHaveURL('/login')
  await page.getByLabel('Email address').fill(user.email)
  await page.getByLabel('Password', { exact: true }).fill('synthetic test password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(dest)
}
async function capture(page: Page, name: string, fullPage = false) {
  if (!process.env.STRATUM_EXPLORER_CAPTURE) return
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.screenshot({ path: '.visual-review-refined/explorer-16b/synthetic-' + name + '.png', caret: 'hide', fullPage })
}
async function scan(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(results.violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([])
}
const section = (page: Page, name: string) => page.getByRole('navigation', { name: 'Investigation sections' }).getByRole('link', { name })

test('registry filters, pagination, UUID lookup and back links preserve context', async ({ page }) => {
  await signIn(page, '/app/wafers')
  await expect(page.getByText('1–25 of 27 wafers')).toBeVisible()
  await capture(page, 'registry-dark')
  const warning = page.getByText('Elevated missingness, Extreme sensor values', { exact: true }).first()
  await warning.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('ELEVATED_MISSINGNESS', { exact: true }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('#registry-equipment option').first()).toHaveAttribute('value', schema.fields.equipment.known_categories[0]!)
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await capture(page, 'registry-light')
  await scan(page)
  await page.getByLabel('Rows per page').selectOption('10')
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByText('11–20 of 27 wafers')).toBeVisible()
  await page.getByLabel('Equipment', { exact: true }).fill('equipment_02')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByText('11–18 of 18 wafers')).toBeVisible()
  const context = page.url()
  await capture(page, 'filtered-page', true)
  await page.getByText('Open a wafer by internal UUID').click()
  await page.getByLabel('Internal wafer UUID').fill(detail.id)
  await page.getByRole('button', { name: 'Open wafer' }).click()
  await expect(page.getByRole('heading', { name: 'Manufacturing record' })).toBeVisible()
  await page.getByRole('link', { name: 'Back to registry' }).click()
  await expect(page).toHaveURL(context)
  await page.getByRole('button', { name: 'Reset filters' }).click()
  await expect(page.getByText('1–25 of 27 wafers')).toBeVisible()
  await scan(page)
  await page.setViewportSize({ width: 820, height: 1050 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(820)
  await capture(page, 'tablet-registry')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.getByText('Registry filters', { exact: true }).click()
  await capture(page, 'mobile-registry-light')
  await page.getByRole('button', { name: 'Switch to dark theme' }).click()
  await capture(page, 'mobile-registry-dark')
  await page.getByRole('table').getByRole('link', { name: /TEST-WAFER-01/ }).click()
  await expect(page).toHaveURL(path)
})

test('Overview opens persisted evidence, both SHAP scales and the physical comparison', async ({ page }) => {
  await signIn(page, '/app')
  await page.getByRole('table').getByRole('link', { name: detail.source_wafer_id! }).click()
  await expect(page.getByRole('heading', { name: 'Manufacturing record' })).toBeVisible()
  await capture(page, 'wafer-overview', true)
  await page.getByText('Ingestion job details').click()
  await expect(page.getByText('succeeded', { exact: true }).last()).toBeVisible()
  await section(page, 'Process inputs').click()
  await page.getByLabel('Find a feature').fill(schema.apc_features[1]!)
  await expect(page.getByText('null · missing')).toBeVisible()
  await capture(page, 'inputs', true)
  await section(page, 'Prediction history').click()
  await expect(page.getByRole('heading', { name: 'Earlier prediction' })).toBeVisible()
  await capture(page, 'history', true)
  await section(page, 'Explainability').click()
  await page.getByLabel('Top features').selectOption('5')
  await expect(page.locator('.wafer-chart li')).toHaveCount(6)
  const rows = page.locator('.wafer-track')
  expect(await rows.first().locator('.positive').getAttribute('style')).toContain('50%')
  expect(await rows.nth(1).locator('.negative').getAttribute('style')).toContain('25%')
  await expect(page.locator('.wafer-chart-axis')).toContainText('+0.8')
  await capture(page, 'thickness', true)
  await scan(page)
  await page.getByRole('button', { name: 'Mean resistance' }).click()
  await expect(page.locator('.wafer-chart-axis')).toContainText('+3.000e-7')
  expect(await rows.first().locator('.positive').getAttribute('style')).toContain('50%')
  await page.getByText('Exact contributions and source values').click()
  const exact = page.getByRole('table', { name: 'Ranked raw-input contributions' })
  await expect(exact.getByRole('row').nth(2)).toContainText('null · missing')
  await expect(exact.getByRole('row').nth(1)).toContainText('3e-7')
  await page.getByText('Exact baseline and reconstruction values').click()
  const expected = explanation(5).explanations.mean_resistance
  const diagnostics = [
    ['SHAP model baseline', expected.base_prediction], ['Fitted prediction', expected.prediction],
    ['Remaining feature contribution', expected.other_feature_contribution], ['Total feature contribution', expected.total_feature_contribution],
    ['Reconstructed prediction', expected.reconstructed_prediction], ['Absolute reconstruction error', expected.reconstruction_error],
  ] as const
  for (const [label, value] of diagnostics) {
    await expect(page.locator('details[open]').getByText(label, { exact: true }).locator('..').locator('dd')).toHaveText(String(value))
  }
  await page.getByText('Current model and research references').click()
  await expect(page.getByText('Global Mean', { exact: true })).toBeVisible()
  await page.getByText('Current model and research references').click()
  await page.getByText('Exact baseline and reconstruction values').click()
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await capture(page, 'resistance-light', true)
  await scan(page)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await capture(page, 'mobile-explanation-light', true)
  await page.getByRole('button', { name: 'Switch to dark theme' }).click()
  await capture(page, 'mobile-explanation-dark', true)
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await section(page, 'Measurements').click()
  const comparison = page.getByRole('table', { name: /Physical measurement comparison/ })
  await expect(comparison.getByRole('row').nth(1)).toContainText('-0.7')
  await expect(comparison.getByRole('row').nth(1)).toContainText('0.4682%')
  await capture(page, 'mobile-comparison-light', true)
  await page.getByRole('button', { name: 'Switch to dark theme' }).click()
  await capture(page, 'mobile-comparison-dark', true)
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await page.setViewportSize({ width: 1440, height: 900 })
  const comparisonRegion = page.getByRole('region', { name: /Physical measurement comparison/ })
  expect(await comparisonRegion.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  await page.setViewportSize({ width: 1280, height: 900 })
  expect(await comparisonRegion.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  await capture(page, 'comparison-light', true)
  const precision = page.getByRole('checkbox', { name: /show exact measurement/i })
  await precision.focus()
  await page.keyboard.press('Space')
  await expect(comparison.getByRole('row').nth(1)).toContainText(String(149.5 - 150.2))
  await precision.uncheck()
  await page.getByRole('button', { name: 'Switch to dark theme' }).click()
  await capture(page, 'comparison-dark', true)
  await scan(page)
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Local TreeSHAP' })).toBeVisible()
})

test('measurement review uses historical identity, waits for explicit confirmation and refreshes detail', async ({ page }) => {
  let current: WaferDetail = detail
  let writes = 0
  await page.route('**' + api, r => r.fulfill({ json: current }))
  await page.route('**' + api + '/measurement', r => {
    expect(r.request().method()).toBe('POST')
    expect(r.request().headers().authorization).toBe('Bearer ' + token.access_token)
    expect(r.request().headers()['idempotency-key']).toBeTruthy()
    writes++
    const payload: MeasurementPayload = r.request().postDataJSON()
    expect(payload.provenance).toEqual({ source_type: 'infineon_alcu', source_wafer_id: detail.source_wafer_id, source_reference: 'apc_spc_AlCu_inputs_outputs.csv', measured_at: null })
    current = measured(payload)
    return r.fulfill({ status: 201, json: { id: current.measurements[0]!.id, wafer_id: detail.id } })
  })
  await signIn(page, path + '?section=measurements')
  await page.getByLabel('Source type').selectOption('infineon_alcu')
  await expect(page.getByLabel('Source reference')).toHaveValue('apc_spc_AlCu_inputs_outputs.csv')
  await capture(page, 'attachment', true)
  await scan(page)
  await page.getByLabel('Measured mean thickness').fill('149.5')
  await page.getByLabel('Measured mean resistance').fill('.00291')
  await page.getByRole('button', { name: 'Review attachment' }).click()
  await expect(page.getByRole('heading', { name: 'Confirm immutable observation' })).toBeVisible()
  expect(writes).toBe(0)
  await capture(page, 'confirmation', true)
  await scan(page)
  await page.getByRole('button', { name: 'Confirm and attach' }).click()
  await expect(page.getByRole('heading', { name: 'Physical measurement', exact: true })).toBeVisible()
  expect(writes).toBe(1)
})

test('registry loading, empty, backend failure and protected read expiry', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>(r => { release = r })
  let status = 200
  await page.route('**/api/v1/wafers?*', async route => {
    await gate
    return route.fulfill({ status, json: status === 200 ? { ...wafers, items: [], total: 0, limit: 25 } :
      envelope(status === 401 ? 'unauthorized' : 'database_unavailable', 'Database unavailable') })
  })
  await signIn(page, '/app/wafers')
  await expect(page.getByText('Loading wafer records')).toBeVisible()
  await capture(page, 'loading')
  release()
  await expect(page.getByText('No wafer records on this page.')).toBeVisible()
  await capture(page, 'empty')
  status = 503
  await page.getByLabel('Rows per page').selectOption('10')
  await expect(page.getByRole('alert')).toHaveText('Database unavailable')
  await capture(page, 'error')
  status = 401
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page).toHaveURL('/login')
  await expect(page.getByText(/Your session expired/)).toBeVisible()
})
