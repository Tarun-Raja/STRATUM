import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page, Route } from '@playwright/test'
import { detail } from '../src/tests/explorerFixtures'
import { envelope, token, user } from '../src/tests/fixtures'
import { analyticsFixtures, qualityReceipt } from '../src/tests/qualityFixtures'

// All API responses are synthetic, including successful attachment receipts.
const waferPath = '/app/wafers/' + detail.id
const evidencePath = waferPath + '?section=quality'
const qualityPath = '/api/v1/analytics/quality'
const attachmentPath = '/api/v1/wafers/' + detail.id + '/quality-observation'

async function mockApi(page: Page, intercept?: (route: Route, url: URL) => Promise<boolean>) {
  await page.route(/\/(api\/v1|health)\//, async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/api/v1/auth/login') return route.fulfill({ json: token })
    if (url.pathname === '/health/ready') return route.fulfill({ status: 503, json: {
      error: { code: 'not_ready', message: 'Synthetic model outage', details: { database: true, model: false } },
    } })
    expect(request.headers().authorization).toBe('Bearer ' + token.access_token)
    if (intercept && await intercept(route, url)) return
    expect(request.method()).toBe('GET')
    if (url.pathname === '/api/v1/auth/me') return route.fulfill({ json: user })
    if (url.pathname === '/api/v1/wafers/' + detail.id) return route.fulfill({ json: detail })
    const data = analyticsFixtures(url.searchParams, url.searchParams.get('equipment') === 'absent' ? 0 : 4)
    if (url.pathname === qualityPath) return route.fulfill({ json: data.quality })
    if (url.pathname === '/api/v1/analytics/overview') return route.fulfill({ json: data.overview })
    throw new Error('Unexpected synthetic route ' + url.pathname)
  })
}

async function signIn(page: Page, path: string) {
  await page.goto(path)
  await expect(page).toHaveURL('/login')
  await page.getByLabel('Email address').fill(user.email)
  await page.getByLabel('Password', { exact: true }).fill('synthetic test password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(path)
}

async function scan(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(result.violations.map(item => [item.id, item.nodes.map(node => node.target)])).toEqual([])
}

test('protected monitoring works during model outage, with keyboard chart access and responsive themes', async ({ page }) => {
  await mockApi(page)
  await signIn(page, '/app/quality?investigation_limit=1')
  await expect(page.getByRole('link', { name: 'Quality Monitoring', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByText('Backend degraded')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Manufacturing-time trends' })).toBeVisible()
  await scan(page)
  const trend = page.getByRole('navigation', { name: 'Quality monitoring sections' }).getByRole('link', { name: 'Trends' })
  await trend.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#qm-trends$/)
  const alternate = page.getByText('View manufacturing trend data')
  await alternate.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('table', { name: 'Manufacturing trend values by bucket' })).toBeVisible()
  await expect(page.getByRole('img', { name: /Matched measured mean · Unavailable/ })).toBeVisible()
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  for (const width of [820, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  await scan(page)
  await page.getByRole('button', { name: 'Switch to dark theme' }).click()
  await scan(page)
  await page.getByRole('link', { name: detail.source_wafer_id! }).click()
  await expect(page).toHaveURL(waferPath)
  await page.getByRole('link', { name: 'Quality Evidence' }).click()
  await expect(page.getByRole('heading', { name: 'Attach recorded quality' })).toBeVisible()
})

test('refresh and bounded URL filters recover from errors and preserve timezone-naive bounds', async ({ page }) => {
  let fail = true
  let lastQuery: URLSearchParams | undefined
  await mockApi(page, async (route, url) => {
    if (url.pathname !== qualityPath) return false
    lastQuery = url.searchParams
    if (!fail) return false
    await route.fulfill({ status: 503, json: envelope('database_unavailable', 'Synthetic database failure') })
    return true
  })
  await signIn(page, '/app/quality')
  await expect(page.getByRole('alert')).toContainText('analytics database is unavailable')
  fail = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Total recorded wafers')).toBeVisible()
  await page.getByLabel('Runstart from (inclusive)').fill('2024-02-29T09:53:01')
  await page.getByLabel('Runstart before (exclusive)').fill('2024-03-01T09:53:01.000001')
  await page.getByLabel('Equipment', { exact: true }).fill('absent')
  await page.getByLabel('Ingestion channel').selectOption('upload')
  await page.getByLabel('Trend grouping').selectOption('day')
  await page.getByLabel('Trend bucket limit').fill('1')
  await page.getByLabel('Investigation limit per target').fill('0')
  await page.getByRole('button', { name: 'Apply filters' }).click()
  await expect(page.getByText('No recorded wafers match these filters.')).toBeVisible()
  expect(Object.fromEntries(lastQuery!)).toMatchObject({
    equipment: 'absent', ingestion_source: 'upload', runstart_from: '2024-02-29T09:53:01',
    runstart_before: '2024-03-01T09:53:01.000001', trend_interval: 'day', trend_limit: '1', investigation_limit: '0',
  })
  await expect(page).toHaveURL(/equipment=absent.*trend_interval=day/)
  await page.getByRole('button', { name: 'Reset filters' }).click()
  await expect(page).toHaveURL('/app/quality')
  await expect(page.getByText('Total recorded wafers')).toBeVisible()
  await page.goBack()
  await expect(page.getByText('No recorded wafers match these filters.')).toBeVisible()
  await expect(page.getByLabel('Equipment', { exact: true })).toHaveValue('absent')
})

test('immutable quality review retries the same payload and key, then reads the canonical receipt', async ({ page }) => {
  let saved = detail
  const attempts: { key: string | undefined; body: string | null }[] = []
  await mockApi(page, async (route, url) => {
    if (url.pathname === '/api/v1/wafers/' + detail.id) {
      await route.fulfill({ json: saved })
      return true
    }
    if (url.pathname !== attachmentPath) return false
    expect(route.request().method()).toBe('POST')
    attempts.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData() })
    const body = route.request().postDataJSON()
    saved = { ...detail, quality_observation: { ...qualityReceipt, ...body } }
    if (attempts.length === 1) await route.abort('failed')
    else await route.fulfill({ status: 200, json: saved.quality_observation })
    return true
  })
  await signIn(page, evidencePath)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByLabel('Thickness quality').selectOption('good')
  await page.getByRole('region', { name: 'Quality evidence' }).getByLabel('Source reference').fill('synthetic-e2e-source')
  await page.getByRole('button', { name: 'Review quality attachment' }).click()
  await expect(page.getByRole('heading', { name: 'Confirm immutable quality observation' })).toBeFocused()
  await expect(page.getByText(/partial attachment closes the slot/)).toBeVisible()
  expect(attempts).toHaveLength(0)
  await scan(page)
  await page.getByRole('button', { name: 'Confirm and attach quality' }).click()
  await expect(page.getByRole('button', { name: 'Retry previous submission' })).toBeVisible()
  await page.getByRole('button', { name: 'Retry previous submission' }).click()
  await expect(page.getByRole('heading', { name: 'Recorded quality evidence' })).toBeVisible()
  expect(attempts).toHaveLength(2)
  expect(attempts[0]?.key).toBeTruthy()
  expect(attempts[1]).toEqual(attempts[0])
  await page.getByText('Quality receipt identifiers').click()
  await expect(page.getByText(qualityReceipt.id, { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /attach quality/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Switch to light theme' }).click()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await scan(page)
})

test('401 responses for analytics and attachment expire the authenticated workspace session', async ({ page }) => {
  let unauthorized = qualityPath
  await mockApi(page, async (route, url) => {
    if (url.pathname !== unauthorized) return false
    await route.fulfill({ status: 401, json: envelope('unauthorized', 'Synthetic expired session') })
    return true
  })
  await page.goto('/app/quality')
  await expect(page).toHaveURL('/login')
  await page.getByLabel('Email address').fill(user.email)
  await page.getByLabel('Password', { exact: true }).fill('synthetic test password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByText(/session expired/i)).toBeVisible()
  unauthorized = attachmentPath
  await signIn(page, evidencePath)
  await page.getByLabel('Recorded stability').selectOption('stable')
  await page.getByRole('region', { name: 'Quality evidence' }).getByLabel('Source reference').fill('synthetic-e2e-expired')
  await page.getByRole('button', { name: 'Review quality attachment' }).click()
  await page.getByRole('button', { name: 'Confirm and attach quality' }).click()
  await expect(page).toHaveURL('/login')
  await expect(page.getByText(/session expired/i)).toBeVisible()
})
