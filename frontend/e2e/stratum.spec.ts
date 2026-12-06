import { schema as explorerSchema } from '../src/tests/explorerFixtures'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { envelope, model, ready, token, user, wafers } from '../src/tests/fixtures'

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('Failed to load resource:')) errors.push(message.text())
  })
  page.on('requestfailed', (request) => {
    if (request.resourceType() !== 'fetch' && request.failure()?.errorText !== 'net::ERR_ABORTED') {
      errors.push(`Asset request failed: ${request.url()}`)
    }
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && response.request().resourceType() !== 'fetch') {
      errors.push(`HTTP ${response.status()} for ${response.url()}`)
    }
  })
  // Intercept every application API call so a browser test cannot write to a local database.
  await page.route(/\/(api\/v1|health)\//, async (route) => {
    const request = route.request()
    const { pathname, search } = new URL(request.url())
    if (pathname === '/health/ready') {
      expect(request.headers().authorization).toBeUndefined()
      return route.fulfill({ json: ready })
    }
    if (pathname === '/api/v1/auth/login') {
      expect(request.method()).toBe('POST')
      expect(request.headers().authorization).toBeUndefined()
      return route.fulfill({ json: token })
    }
    expect(request.headers().authorization).toBe(`Bearer ${token.access_token}`)
    if (pathname === '/api/v1/auth/me') return route.fulfill({ json: user })
    if (pathname === '/api/v1/wafers') {
      expect(['?limit=5&offset=0', '?limit=25&offset=0']).toContain(search)
      return route.fulfill({ json: wafers })
    }
    if (pathname === '/api/v1/models/schema') return route.fulfill({ json: explorerSchema })
    if (pathname === '/api/v1/models/current') return route.fulfill({ json: model })
    throw new Error(`Unexpected browser fixture request: ${pathname}`)
  })
  collectedErrors.set(page, errors)
})

const collectedErrors = new WeakMap<Page, string[]>()
test.afterEach(({ page }) => expect(collectedErrors.get(page)).toEqual([]))

async function capture(page: Page, name: string) {
  if (!process.env.STRATUM_CAPTURE) return
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.screenshot({ path: `.visual-review-refined/${name}.png`, caret: 'hide' })
}

async function checkAccessibility(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) }))).toEqual([])
}

async function signIn(page: Page) {
  await page.getByLabel('Email address').fill(user.email)
  await page.getByLabel('Password', { exact: true }).fill('synthetic test password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}

test('metrology imports schema-shaped inputs, downloads a template and saves ordered CSV predictions', async ({ page }) => {
  // Published schema, with synthetic input values and synthetic API responses.
  const schema = JSON.parse(readFileSync(join(process.cwd(), '../ml/results/inference_schema.json'), 'utf8'))
  const [sensor, secondSensor] = schema.apc_features as string[]
  const inputs = Object.fromEntries((schema.apc_features as string[]).map(name => [name, name === sensor ? 0.125 : null]))
  const fixture = { model_version: schema.schema_version, inputs: { ...inputs, equipment: null } }
  const result = {
    job_id: 'synthetic-job', model_version: '1.0.0', record_count: 1, output_scale: 'dataset_units',
    interpretation: 'Virtual metrology estimates for engineering review; not wafer acceptance decisions.',
  }
  const row = {
    equipment: null, predictions: { mean_thickness: 147.2, mean_resistance: 0.00231 },
    warnings: { has_warning: true, codes: ['MISSING_EQUIPMENT'], missing_apc_inputs: 109, extreme_apc_inputs: 0,
      constant_feature_deviations: 0, previously_unobserved_features: 0, calibrated_uncertainty: false },
  }
  await page.route('**/api/v1/models/schema', route => route.fulfill({ json: schema }))
  await page.route('**/api/v1/predictions', async route => {
    expect(route.request().headers()['idempotency-key']).toBeTruthy()
    expect(route.request().postDataJSON()).toEqual({ inputs: fixture.inputs })
    await route.fulfill({ status: 201, json: {
      ...result, wafer_id: 'synthetic-wafer', prediction_id: 'synthetic-prediction', records: [{ ...row, row_index: 0 }],
    } })
  })
  const header = (schema.required_columns as string[]).join(',')
  await page.route('**/api/v1/models/template', async route => {
    expect(route.request().headers().authorization).toBe('Bearer ' + token.access_token)
    await route.fulfill({ contentType: 'text/csv; charset=utf-8', body: header + '\r\n' })
  })
  let uploads = 0
  await page.route('**/api/v1/ingestion?*', async route => {
    uploads++
    const req = route.request()
    expect(req.headers()['idempotency-key']).toBeTruthy()
    expect(req.headers()['content-type']).toContain('multipart/form-data; boundary=')
    expect(req.postData()).toContain('name="file"')
    expect(new URL(req.url()).search).toBe('?format=' + (uploads === 1 ? 'historical' : 'prediction'))
    if (uploads === 1) return route.fulfill({ status: 422, json: envelope('invalid_csv', 'Invalid CSV', {
      errors: [{ row: 3, column: secondSensor, code: 'invalid_number', message: 'Expected a finite number' }],
      truncated: true,
    }) })
    return route.fulfill({ status: 201, json: {
      ...result, record_count: 2, status: 'succeeded', succeeded_count: 2, failed_count: 0,
      records: [1, 2].map(source_row => ({ ...row, source_row, row_index: source_row - 1,
        wafer_id: 'synthetic-wafer-' + source_row, prediction_id: 'synthetic-prediction-' + source_row })),
    } })
  })
  await page.route('**/api/v1/jobs/synthetic-job', route => route.fulfill({ json: {
    id: result.job_id, source_type: 'csv', status: 'succeeded', record_count: 2,
    succeeded_count: 2, failed_count: 0, error_summary: null,
  } }))

  await page.goto('/app/metrology')
  await expect(page).toHaveURL('/login')
  await signIn(page)
  await expect(page.getByRole('heading', { name: 'Parameter editor' })).toBeVisible()
  await expect(page.getByText('0 populated · 110 missing')).toBeVisible()
  const chooseJson = page.getByRole('button', { name: 'Choose JSON file' })
  const jsonName = 'synthetic-' + 'development-example-'.repeat(7) + 'inputs.json'
  await chooseJson.focus()
  const chooser = page.waitForEvent('filechooser')
  await page.keyboard.press('Enter')
  await (await chooser).setFiles({
    name: jsonName, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)),
  })
  await expect(page.getByText(jsonName, { exact: true })).toBeVisible()
  await expect(page.getByText('1 populated · 109 missing')).toBeVisible()
  await page.getByLabel('Find APC parameters').fill(sensor!)
  await expect(page.getByLabel(sensor!, { exact: true })).toHaveValue('0.125')
  await page.getByRole('button', { name: 'Run prediction' }).click()
  await expect(page.getByText('Prediction saved')).toBeVisible()
  await expect(page.getByRole('link', { name: 'synthetic-wafer', exact: true })).toHaveAttribute('href', '/app/wafers/synthetic-wafer')
  await checkAccessibility(page)
  await capture(page, 'metrology-single-fixture')
  if (process.env.STRATUM_CAPTURE) await page.screenshot({ path: '.visual-review-refined/metrology-picker-dark.png', fullPage: true })
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await checkAccessibility(page)
  if (process.env.STRATUM_CAPTURE) await page.screenshot({ path: '.visual-review-refined/metrology-picker-light.png', fullPage: true })
  await page.getByRole('button', { name: 'Switch to dark theme' }).click()
  await page.getByRole('button', { name: 'Batch CSV' }).click()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download CSV template' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('stratum-inputs.csv')
  expect(readFileSync((await download.path())!, 'utf8')).toBe(header + '\r\n')
  await expect(page.getByRole('button', { name: 'Choose CSV file' })).toBeVisible()
  const fileInput = page.getByLabel('CSV file', { exact: true })
  await fileInput.setInputFiles({ name: 'empty.csv', mimeType: 'text/csv', buffer: Buffer.alloc(0) })
  await expect(page.getByText('Select one nonempty .csv file.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Upload and predict' })).toBeDisabled()
  await page.getByLabel('CSV format').selectOption('historical')
  await fileInput.setInputFiles({ name: 'invalid.csv', mimeType: 'text/csv', buffer: Buffer.from('invalid') })
  await page.getByRole('button', { name: 'Upload and predict' }).click()
  const issues = page.getByRole('table', { name: 'CSV validation issues' })
  await expect(issues.getByRole('cell', { name: '3', exact: true })).toBeVisible()
  await expect(issues.getByRole('cell', { name: secondSensor })).toBeVisible()
  await expect(page.getByText('Additional issues were omitted by the server.')).toBeVisible()
  await page.getByRole('button', { name: 'Remove file' }).click()
  await page.getByLabel('CSV format').selectOption('prediction')
  await fileInput.setInputFiles({ name: 'synthetic.csv', mimeType: 'text/csv', buffer: Buffer.from(header + '\n') })
  await page.getByRole('button', { name: 'Upload and predict' }).click()
  const rows = page.getByRole('table', { name: 'Saved predictions in CSV order' }).getByRole('row')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(1).locator('a')).toHaveAttribute('href', '/app/wafers/synthetic-wafer-1')
  await expect(rows.nth(1).getByRole('rowheader')).toHaveText('1')
  await expect(rows.nth(2).getByRole('rowheader')).toHaveText('2')
  await rows.nth(1).getByText('1 warning codes').click()
  await expect(rows.nth(1).getByText('MISSING_EQUIPMENT')).toBeVisible()
  await page.getByRole('button', { name: 'Get job details' }).click()
  await expect(page.getByText(/Persisted job succeeded/)).toBeVisible()
  await checkAccessibility(page)
  await capture(page, 'metrology-batch-fixture')
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await capture(page, 'metrology-batch-mobile')
  await page.getByRole('button', { name: 'Single Wafer' }).click()
  await expect(page.getByText('Prediction saved')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.getByRole('link', { name: 'View saved prediction' }).click()
  await expect(page.locator('#metrology-prediction-results')).toBeInViewport()
  await capture(page, 'metrology-single-mobile')
})

async function scrollToSection(page: Page, selector: string, inset = 0) {
  await page.locator(selector).evaluate((element, offset) => {
    window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top + offset)
  }, inset)
  await page.evaluate(() => new Promise<void>((settled) => requestAnimationFrame(() => requestAnimationFrame(() => settled()))))
}

test('desktop landing scrubs and reverses the wafer, pins the pipeline, and reaches real sign-in', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Precision at every layer.' })).toBeVisible()
  await expect(page.locator('.landing')).toHaveAttribute('data-motion', 'enhanced')
  await checkAccessibility(page)
  await expect(page.locator('.hero-line > span').last()).toHaveCSS('transform', 'none')
  await capture(page, '01-desktop-hero-dark')

  await expect(page.locator('.wafer-sticky .study-layer').first()).toBeVisible()
  const layer = page.locator('.wafer-sticky .study-layer[data-layer="5"]')
  const verticalOffset = () => layer.evaluate((element) => new DOMMatrix(getComputedStyle(element).transform).m42)
  const initial = await verticalOffset()
  for (const [name, offset] of [['early', .22], ['middle', .55]] as const) {
    await scrollToSection(page, '.material-story', 900 * offset)
    await capture(page, '01-material-' + name)
  }
  await scrollToSection(page, '#material', 80)
  await expect.poll(verticalOffset).toBeGreaterThan(initial)
  await capture(page, '02-material-transition')
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect.poll(verticalOffset).toBeCloseTo(initial)

  await page.getByRole('link', { name: 'Method' }).click()
  await expect(page).toHaveURL('/#signal')
  await expect(page.locator('.pipeline-stages li').first()).toBeInViewport({ ratio: .98 })
  await capture(page, '03-pipeline-entry')
  await scrollToSection(page, '#signal', 300)
  const track = page.locator('.pipeline-track')
  await expect(track).toHaveCSS('transform', /matrix\(1, 0, 0, 1, -/)
  await expect.poll(async () => {
    const offset = await page.locator('.signal-active').first().getAttribute('stroke-dashoffset')
    return offset !== null && Number(offset) > 0 && Number(offset) < 1
  }).toBe(true)
  await capture(page, '03-pinned-pipeline')
  const travel = await track.evaluate((element) => element.scrollWidth - document.documentElement.clientWidth)
  await scrollToSection(page, '.pin-spacer', travel - 1)
  await expect(page.locator('.pipeline-stages li').last()).toBeInViewport({ ratio: .98 })
  await capture(page, '03-pipeline-exit')
  await scrollToSection(page, '#research')
  await capture(page, '04-research')
  await scrollToSection(page, '.attribution', -70)
  await capture(page, '05-attribution')
  await page.getByRole('button', { name: 'Resistance', exact: true }).click()
  await expect(page.getByText('0.002908839', { exact: true })).toBeVisible()
  await capture(page, '05-attribution-resistance')
  await scrollToSection(page, '#workspace', -530)
  const preview = page.locator('.workspace-preview')
  await expect(preview).toHaveCSS('transform', /^matrix3d/)
  const tilted = await preview.evaluate((element) => getComputedStyle(element).transform)
  await scrollToSection(page, '#workspace', 40)
  await expect(preview).not.toHaveCSS('transform', tilted)
  await capture(page, '06-workspace-reveal')
  await page.getByRole('link', { name: 'Enter STRATUM', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to STRATUM' })).toBeVisible()
  await expect(page.locator('.pin-spacer')).toHaveCount(0)
  await capture(page, '07-sign-in')
  await checkAccessibility(page)
  await page.getByRole('link', { name: 'Create an account' }).click()
  await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible()
  await capture(page, '08-register')
})

test('material artwork has a vector fallback when bitmap decoding fails', async ({ page }) => {
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = function () {
      return this.src.endsWith('.webp') ? Promise.reject(new Error('Synthetic decode failure')) : decode.call(this)
    }
  })
  await page.goto('/')
  await expect(page.locator('.wafer-sticky .material-study > svg')).toBeVisible()
  await expect(page.locator('.wafer-sticky .study-layer').first()).toBeHidden()
  await expect(page.getByRole('link', { name: 'Enter workspace' })).toBeVisible()
})

test('tablet and reduced-motion layouts keep the complete story in normal document flow', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1024 })
  await page.goto('/')
  await expect(page.locator('.hero-art')).toBeVisible()
  await expect(page.locator('.pin-spacer')).toHaveCount(0)
  await capture(page, '09-tablet-hero')

  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.locator('.landing')).toHaveAttribute('data-motion', 'enhanced')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('.landing')).not.toHaveAttribute('data-motion', 'enhanced')
  await expect(page.locator('.pin-spacer')).toHaveCount(0)
  await expect(page.locator('.hero-art')).toBeVisible()
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await capture(page, '10-desktop-hero-light-static')
  await checkAccessibility(page)
})

test('authenticated workspace displays API fields, collapses, switches theme, and logs out', async ({ page }) => {
  await page.goto('/app')
  await expect(page).toHaveURL('/login')
  await signIn(page)
  await expect(page).toHaveURL('/app')
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await expect(page.getByText('27', { exact: true })).toBeVisible()
  await expect(page.getByText('Backend ready')).toBeVisible()
  await expect(page.getByText('1.230000% MAPE')).toBeVisible()
  await expect(page.getByRole('table').getByRole('link', { name: 'TEST-WAFER-01' })).toBeVisible()
  await capture(page, '11-fixture-workspace-dark')
  await checkAccessibility(page)

  await page.getByRole('button', { name: 'Collapse sidebar' }).click()
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await capture(page, '12-fixture-workspace-light-collapsed')
  await checkAccessibility(page)

  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('link', { name: /Research/ }).click()
  await page.getByText('Recorded evaluation precision').click()
  await expect(page.getByText(/0\.7861786268677532% MAPE/)).toBeVisible()
  await page.getByRole('button', { name: 'Account menu' }).click()
  await expect(page.getByText(user.email)).toBeVisible()
  await page.getByRole('menuitem', { name: 'Log out' }).click()
  await expect(page).toHaveURL('/login')
  await expect(page.getByRole('heading', { name: 'Sign in to STRATUM' })).toBeVisible()
  const storage = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage }, cookies: document.cookie }))
  expect(storage).toEqual({ local: { 'stratum-theme': 'light' }, session: {}, cookies: '' })
})

test('mobile layout has no page overflow and navigation uses a keyboard-dismissable drawer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Precision at every layer.' })).toBeVisible()
  await expect(page.locator('.pin-spacer')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await capture(page, '13-mobile-hero')
  await page.getByRole('link', { name: 'Enter workspace' }).click()
  await signIn(page)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await expect(page.getByText('27', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await capture(page, '14-mobile-fixture-workspace')
  const trigger = page.getByRole('button', { name: 'Open workspace navigation' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  const drawer = page.getByRole('dialog', { name: 'Workspace' })
  await expect(drawer).toBeVisible()
  await capture(page, '15-mobile-navigation')
  await page.keyboard.press('Escape')
  await expect(drawer).not.toBeVisible()
  await expect(trigger).toBeFocused()
  await trigger.click()
  await drawer.getByRole('link', { name: 'Wafer Explorer' }).click()
  await expect(page).toHaveURL('/app/wafers')
  await expect(page.getByRole('table', { name: 'Owned wafer observations' })).toBeVisible()
  await page.reload()
  await expect(page).toHaveURL('/login')
})

test('overview distinguishes readiness degradation, an empty wafer page and unavailable model data', async ({ page }) => {
  await page.route('**/health/ready', (route) => route.fulfill({ status: 503, json: envelope('not_ready', 'Application readiness checks failed', { database: true, model: false }) }))
  await page.route('**/api/v1/models/current', (route) => route.fulfill({ status: 503, json: envelope('model_unavailable', 'Trusted model unavailable') }))
  await page.route('**/api/v1/wafers?*', (route) => route.fulfill({ json: { ...wafers, total: 0, items: [] } }))
  await page.goto('/login')
  await signIn(page)
  await expect(page.getByText('Backend degraded')).toBeVisible()
  await expect(page.getByText('No wafer records in this account yet.')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveText('Trusted model unavailable')
  await expect(page.getByText('0', { exact: true })).toBeVisible()
  await expect(page.getByText('1.230000% MAPE')).toHaveCount(0)
})

test('the in-memory session expires using the backend lifetime', async ({ page }) => {
  await page.clock.install()
  await page.route('**/api/v1/auth/login', (route) => route.fulfill({ json: { ...token, expires_in: 30 } }))
  await page.goto('/login')
  await signIn(page)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await page.clock.fastForward(31_000)
  await expect(page).toHaveURL('/login')
  await expect(page.getByText(/Your session expired/)).toBeVisible()
})
