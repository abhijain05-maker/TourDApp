// TechGen pages follow what changes in another tab, and the Refresh button of QuickDev works on every page without losing input.
// The UI5 runtime comes from the CDN, so this needs internet.
import { test, expect } from '@playwright/test'

const T = '/odata/v4/tour'
const Q = '/odata/v4/qtest'
const A = '/odata/v4/techgen-admin'
const stamp = Date.now()
const guides = []
let projectId
let projectName
let caseId

const call = async (request, baseURL, method, path, data) => {
  const res = await request[method](`${baseURL}${path}`, { data, headers: { origin: baseURL } })
  expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy()
  const text = await res.text()
  return text ? JSON.parse(text) : null
}

const guideline = async (request, baseURL, name) => {
  const row = await call(request, baseURL, 'post', `${A}/Guidelines`, { name, fileName: 'g.txt', mimeType: 'text/plain', content: Buffer.from(`Names start with Z. ${name}`).toString('base64') })
  guides.push(row.ID)
}

test.beforeAll(async ({ playwright, baseURL }) => {
  const request = await playwright.request.newContext()
  projectName = `Refresh e2e ${stamp}`
  projectId = (await call(request, baseURL, 'post', `${T}/Projects`, { name: projectName })).ID
  caseId = JSON.parse((await call(request, baseURL, 'post', `${Q}/saveCase`, { projectID: projectId, data: JSON.stringify({ title: 'Seeded case', steps: [{ action: 'Open the app' }] }) })).value).ID
  await request.dispose()
})

test.afterAll(async ({ playwright, baseURL }) => {
  const request = await playwright.request.newContext()
  const { value } = await call(request, baseURL, 'get', `${A}/Guidelines?$select=ID,name`)
  for (const g of value) if (guides.includes(g.ID) || g.name.endsWith(String(stamp))) await call(request, baseURL, 'delete', `${A}/Guidelines(${g.ID})`)
  await call(request, baseURL, 'delete', `${T}/Projects(${projectId})`)
  await request.dispose()
})

for (const [name, url] of [
  ['the separate app', () => '/techgen/index.html'],
  ['QuickDev', () => `/quickdev/index.html#/p/${projectId}/spec/new`],
])
  test(`${name}: a guideline uploaded in another tab appears in the open wizard, the choice stays`, async ({ context, request, baseURL }) => {
    const first = `First ${name} ${stamp}`
    const second = `Second ${name} ${stamp}`
    await guideline(request, baseURL, first)
    const wizard = await context.newPage()
    await wizard.goto(url())
    const combo = wizard.locator('[id$="--guidelineMultiCombo"]')
    const options = wizard.locator('.sapMMultiComboBoxList li, .sapMPopover li')
    await expect(combo).toBeVisible({ timeout: 60_000 })
    await combo.locator('[id$="-arrow"]').click()
    await options.filter({ hasText: first }).click()
    await wizard.keyboard.press('Escape')
    await expect(combo.locator('.sapMToken')).toHaveCount(1)

    const settings = await context.newPage()
    await settings.goto('/techgen/index.html#/settings')
    await settings.locator('[id$="--gName"] input').fill(second, { timeout: 60_000 })
    await settings.locator('input[type=file][id*="guidelineUploader"]').setInputFiles({ name: 'second.txt', mimeType: 'text/plain', buffer: Buffer.from('Every service logs its errors.') })
    await settings.getByRole('button', { name: 'Save Guideline' }).click()
    await expect(settings.getByText(second)).toBeVisible()

    // no reload and no click on Refresh
    await wizard.bringToFront()
    await combo.locator('[id$="-arrow"]').click()
    await expect(options.filter({ hasText: second })).toBeVisible()
    await wizard.keyboard.press('Escape')
    await expect(combo.locator('.sapMToken')).toHaveCount(1)
    await expect(combo.locator('.sapMToken')).toContainText(first)
  })

test('the separate app: Refresh on every page', async ({ page }) => {
  const problems = []
  page.on('pageerror', (e) => problems.push(e.message))
  for (const hash of ['', 'settings', 'history']) {
    await page.goto(`/techgen/index.html#/${hash}`)
    await page.locator('[id$="--refreshButton"]').click({ timeout: 60_000 })
    await expect(page.getByText('Refreshed.')).toBeVisible()
    await expect(page.getByText('Refreshed.')).toBeHidden()
  }
  expect(problems).toEqual([])
})

test('QuickDev: Refresh works on every page', async ({ page }) => {
  test.setTimeout(240_000)
  const problems = []
  page.on('pageerror', (e) => problems.push(e.message))
  const at = `p/${projectId}`
  const pages = ['', at]
  for (const s of ['spec', 'spec/new', 'spec/library', 'files', 'test/scripts', `test/case/${caseId}`, 'review', 'settings', 'settings/guidelines']) pages.push(`${at}/${s}`)
  for (const s of ['recordings', 'tours', 'help']) pages.push(`${at}/design?tab=${s}`)
  for (const s of ['dashboard', 'requirements', 'cases', 'matrix', 'runs', 'automation', 'setup']) pages.push(`${at}/test?tab=${s}`)
  for (const s of ['readiness', 'checklist', 'cutover', 'runbook']) pages.push(`${at}/golive?tab=${s}`)
  await page.goto('/quickdev/index.html')
  const refresh = page.locator('[id$="--refreshButton"]')
  await expect(refresh).toBeVisible({ timeout: 60_000 })
  for (const hash of pages) {
    await page.evaluate((h) => (window.location.hash = `#/${h}`), hash)
    await page.waitForTimeout(1500)
    await refresh.click()
    await expect(page.getByText('Refreshed', { exact: true }), hash).toBeVisible()
    await expect(page.getByText('Refreshed', { exact: true }), hash).toBeHidden()
  }
  expect(problems).toEqual([])
})

test('QuickDev: Refresh shows a change made elsewhere, and keeps what is not saved', async ({ page, request, baseURL }) => {
  await page.goto(`/quickdev/index.html#/p/${projectId}/test?tab=cases`)
  await expect(page.getByText('Seeded case')).toBeVisible({ timeout: 60_000 })
  await call(request, baseURL, 'post', `${Q}/saveCase`, { projectID: projectId, data: JSON.stringify({ title: 'Case of a colleague', steps: [] }) })
  await page.locator('[id$="--refreshButton"]').click()
  await expect(page.getByText('Case of a colleague')).toBeVisible()

  await page.evaluate((h) => (window.location.hash = h), `#/p/${projectId}/settings`)
  const name = page.locator('[id$="--setName"] input')
  await expect(name).toHaveValue(projectName)
  await name.fill('Typed, not saved')
  await page.locator('[id$="--refreshButton"]').click()
  await expect(page.getByText(/Not refreshed: this page has changes/)).toBeVisible()
  await expect(name).toHaveValue('Typed, not saved')
})

test('QuickDev: "Add existing" is always there', async ({ page }) => {
  await page.goto(`/quickdev/index.html#/p/${projectId}/spec`)
  await page.locator('[id$="--addExistingButton"]').click({ timeout: 60_000 })
  await expect(page.getByText('Add a specification to this project')).toBeVisible()
})
