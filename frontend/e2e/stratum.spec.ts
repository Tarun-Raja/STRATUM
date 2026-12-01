import AxeBuilder from '@axe-core/playwright'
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
      expect(search).toBe('?limit=5&offset=0')
      return route.fulfill({ json: wafers })
    }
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
  await expect(page.getByText('Planned · Phase 4.4.3')).toBeVisible()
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
