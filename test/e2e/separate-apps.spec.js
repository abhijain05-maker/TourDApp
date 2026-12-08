// Each area as an app of its own (the same shell with one area): same data as QuickDev, and QuickDev itself is unchanged.
// The UI5 runtime comes from the CDN, so this needs internet.
import { test, expect } from '@playwright/test'

const T = '/odata/v4/tour'
const Q = '/odata/v4/qtest'
const name = `Apps e2e ${Date.now()}`
let id

const send = async (request, baseURL, method, path, data) => {
  const res = await request[method](`${baseURL}${path}`, { data, headers: { origin: baseURL } })
  expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy()
  return method === 'post' ? res.json() : null
}
const saveCase = (title) => ({ projectID: id, data: JSON.stringify({ title, steps: [{ action: 'Open' }] }) })

test.beforeAll(async ({ playwright, baseURL }) => {
  const request = await playwright.request.newContext()
  id = (await send(request, baseURL, 'post', `${T}/Projects`, { name })).ID
  await send(request, baseURL, 'post', `${Q}/saveCase`, saveCase('First case'))
  await request.dispose()
})
test.afterAll(async ({ playwright, baseURL }) => {
  const request = await playwright.request.newContext()
  await send(request, baseURL, 'delete', `${T}/Projects(${id})`)
  await request.dispose()
})

const nav = (page) => page.locator('[id$="--navList"]')

for (const [url, title, inside, hash, areas, missing] of [
  ['design', 'QuickDev Design', 'Recordings', 'design', ['Design', 'Files', 'Settings'], ['Review', 'Testing', 'Go-live', 'Specification', 'Overview']],
  ['quickreview', 'QuickDev Review', 'Reviews', 'review', ['Review', 'Settings'], ['Design', 'Testing', 'Go-live', 'Files']],
  ['quicktest', 'QuickDev Testing', 'Test cases', 'test', ['Testing', 'Files', 'Settings'], ['Design', 'Review', 'Go-live']],
  ['golive', 'QuickDev Go-live', 'Readiness', 'golive', ['Go-live', 'Files', 'Settings'], ['Design', 'Review', 'Testing']],
])
  test(`/${url}/ shows its projects and only its area`, async ({ page }) => {
    const problems = []
    page.on('pageerror', (e) => problems.push(e.message))
    await page.goto(`/${url}/index.html`)
    await expect(page.locator('.qdBrandName')).toHaveText(title, { timeout: 60_000 })
    await expect(page).toHaveTitle(title)
    await page.locator('.qdProjCard', { hasText: name }).locator('.qdProjTitle').click()
    await expect(page).toHaveURL(new RegExp(`app=\\w+#/p/${id}/${hash}`))
    for (const a of areas) await expect(nav(page).getByText(a, { exact: true }).first(), a).toBeVisible()
    for (const a of missing) await expect(nav(page).getByText(a, { exact: true }), a).toHaveCount(0)
    await expect(nav(page).getByText(inside, { exact: true }).first()).toBeVisible()
    expect(problems).toEqual([])
  })

test('a page of another area opens in the whole QuickDev, and Back returns to the app', async ({ page }) => {
  await page.goto(`/quicktest/index.html#/p/${id}/test?tab=cases`)
  await expect(page.getByText('First case')).toBeVisible({ timeout: 60_000 })
  await page.evaluate((h) => (window.location.hash = h), `#/p/${id}/review`)
  await expect(nav(page).getByText('Specification', { exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('.qdBrandName')).toHaveText('QuickDev')
  expect(page.url()).not.toContain('app=')
  await page.goBack()
  await expect(page.locator('.qdBrandName')).toHaveText('QuickDev Testing', { timeout: 60_000 })
  await expect(page.getByText('First case')).toBeVisible()
})

test('the Apps menu of QuickDev opens the same project in the separate app; a change there shows in QuickDev by itself', async ({ context }) => {
  const whole = await context.newPage()
  await whole.setViewportSize({ width: 1600, height: 900 })
  await whole.goto(`/quickdev/index.html#/p/${id}/test?tab=cases`)
  await expect(whole.getByText('First case')).toBeVisible({ timeout: 60_000 })
  await expect(nav(whole).getByText('Specification', { exact: true })).toBeVisible()
  await whole.locator('[id$="--appsButton"]').click()
  const opened = context.waitForEvent('page')
  await whole.getByRole('menuitem', { name: 'Testing' }).click()
  const app = await opened
  await expect(app.locator('.qdBrandName')).toHaveText('QuickDev Testing', { timeout: 60_000 })
  await expect(app.locator('[id$="--projectSwitch"]')).toContainText(name)

  await app.evaluate(([url, body]) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.status), [`${Q}/saveCase`, saveCase('Case from the app')])
  await expect(whole.getByText('Case from the app')).toHaveCount(0)
  // what the browser does when the user comes back to the tab
  await whole.bringToFront()
  await whole.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(whole.getByText('Case from the app')).toBeVisible()
})

test('the separate TechGen app offers the projects of QuickDev', async ({ page }) => {
  await page.goto('/techgen/index.html')
  await expect(page.locator('[id$="--guidelineMultiCombo"]')).toBeVisible({ timeout: 60_000 })
  const items = () => page.evaluate(() => sap.ui.require('sap/ui/core/Element').registry.filter((e) => e.getId().endsWith('--projectSelect'))[0].getItems().map((i) => i.getText()))
  await expect.poll(items).toContain(name)
  expect((await items())[0]).toBe('No project')
})
