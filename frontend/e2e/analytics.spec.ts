import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { analyticsModel } from '../src/tests/analyticsFixture'
import { ready, token, user, envelope } from '../src/tests/fixtures'
import type { AnalyticsModel } from '../src/features/analytics/model'

const folder = '.visual-review/model-analytics'
const capture = process.env.STRATUM_ANALYTICS_CAPTURE === '1'
// Optional offline response from the verified handler. Auth, transport and failures are always simulated.
const model: AnalyticsModel = process.env.STRATUM_ANALYTICS_RECORDED === '1'
  ? JSON.parse(readFileSync(folder + '/current-model.json', 'utf8')) : analyticsModel

async function snap(page: Page, name: string) {
  if (!capture) return
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await page.screenshot({ path: folder + '/synthetic-session-' + name + '.png', fullPage: true, caret: 'hide' })
}
async function scan(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(result.violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([])
}
async function signIn(page: Page, path: string) {
  await page.goto(path)
  await expect(page).toHaveURL('/login')
  await page.getByLabel('Email address').fill(user.email)
  await page.getByLabel('Password', { exact: true }).fill('synthetic test password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(path)
}
test.beforeEach(async ({ page }) => {
  await page.route(/\/(api\/v1|health)\//, async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path === '/api/v1/auth/login') return route.fulfill({ json: token })
    expect(req.method()).toBe('GET')
    if (path === '/health/ready') return route.fulfill({ json: ready })
    expect(req.headers().authorization).toBe('Bearer ' + token.access_token)
    if (path === '/api/v1/auth/me') return route.fulfill({ json: user })
    if (path === '/api/v1/models/current') return route.fulfill({ json: model })
    throw new Error('Unexpected fixture request ' + path)
  })
})

test('protected analytics navigation, original-scale performance and keyboard-operable attribution', async ({ page }) => {
  test.setTimeout(90000)
  await signIn(page, '/app/models')
  await expect(page.getByRole('link', { name: 'Model Analytics', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: 'Loaded model' })).toBeVisible()
  await snap(page, 'overview')
  await scan(page)
  const thickness = page.getByRole('link', { name: /Mean thickness.*Inspect performance/ })
  await thickness.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/section=performance&target=mean_thickness/)
  await expect(page.getByText('35.9484%')).toBeVisible()
  await snap(page, 'thickness-performance')
  await scan(page)
  await page.getByLabel('Target', { exact: true }).selectOption('mean_resistance')
  await page.getByLabel('Show exact values').check()
  await expect(page.locator('.ma-metrics').getByText(String(model.final_evaluation.metrics.mean_resistance.mae), { exact: true })).toBeVisible()
  await page.getByLabel('Show exact values').uncheck()
  await page.getByText('MAE reductions against supplementary baselines').click()
  await page.getByText('Aggregate metric intervals from the loaded bundle').click()
  await expect(page.getByText('35.8240%')).toBeVisible()
  await snap(page, 'resistance-performance')
  const section = page.getByRole('navigation', { name: 'Model analytics sections' })
  await section.getByRole('link', { name: 'Explainability' }).click()
  await page.getByLabel('Features shown').selectOption('10')
  await expect(page.locator('.ma-bar-label').first()).toHaveText(model.global_explainability!.top_features.mean_resistance[0]!.feature)
  await page.getByText('Compare shared APC predictors across targets').click()
  await snap(page, 'resistance-shap')
  await scan(page)
  await page.getByLabel('Target', { exact: true }).selectOption('mean_thickness')
  await page.getByLabel('Importance scale').selectOption('absolute')
  await snap(page, 'thickness-shap')
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await page.setViewportSize({ width: 820, height: 1180 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(820)
  await snap(page, 'tablet-light')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await snap(page, 'mobile-shap-light')
  await scan(page)
  await section.getByRole('link', { name: 'Configuration' }).click()
  await page.getByLabel('Target', { exact: true }).selectOption('mean_resistance')
  await expect(page.getByText('837', { exact: true })).toBeVisible()
  await snap(page, 'mobile-configuration')
  await page.setViewportSize({ width: 1440, height: 900 })
  await snap(page, 'configuration-light')
  await section.getByRole('link', { name: 'Experiments' }).click()
  await page.getByLabel('Target', { exact: true }).selectOption('mean_thickness')
  await expect(page.getByRole('table', { name: 'Original-validation comparisons' })).toBeVisible()
  await page.getByText('Refined XGBoost candidates on the five original-training folds').click()
  await expect(page.getByRole('table', { name: 'XGBoost candidate selection on chronological training folds' }).getByRole('row')).toHaveCount(11)
  await snap(page, 'experiments')
  await section.getByRole('link', { name: 'Methodology' }).click()
  await expect(page.getByRole('table', { name: /chronological outer-fold/ })).toBeVisible()
  await snap(page, 'chronology')
  await scan(page)
  await section.getByRole('link', { name: 'Error analysis' }).click()
  await page.getByLabel('Group observations by').selectOption('Property-Specific Measured Quality')
  await expect(page.getByText('Unrepresented')).toBeVisible()
  await snap(page, 'errors')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Switch to dark theme' }).click()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await snap(page, 'mobile-errors-dark')
})

test('loading and service outage preserve historical research and retry restores the model', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>(r => { release = r })
  await page.route('**/api/v1/models/current', async route => {
    await gate
    await route.fulfill({ status: 503, json: envelope('model_unavailable', 'Trusted model unavailable') })
  }, { times: 1 })
  await signIn(page, '/app/models?section=methodology')
  await expect(page.getByText('Loading model information')).toBeVisible()
  await snap(page, 'loading')
  release()
  await expect(page.getByRole('alert')).toContainText('Trusted model unavailable')
  await expect(page.getByRole('heading', { name: 'Chronological evaluation' })).toBeVisible()
  await snap(page, 'unavailable')
  await scan(page)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Model service available · v' + model.model_version)).toBeVisible()
})
