// QuickDev Journey, KPMG edition (app/journey-kpmg): the same checks as journey.spec.js, plus the theme switch.
import { test, expect } from '@playwright/test'

const URL = '/journey-kpmg/index.html'
let problems
test.beforeEach(async ({ page }) => {
  problems = []
  await page.route(/:35729/, (r) => r.abort()) // cds watch reloads open pages when a file changes, also in the middle of a test
  page.on('pageerror', (e) => problems.push(e.message))
})
test.afterEach(() => expect(problems).toEqual([]))

const hash = (page) => page.evaluate(() => location.hash)
const trainAt = async (page) => Number(await page.locator('#map .train').getAttribute('data-at'))

test('the page opens on Requirements: no cover, no start button', async ({ page }) => {
  await page.goto(URL)
  expect(await hash(page)).toBe('#requirements')
  await expect(page.locator('h1')).toContainText('Requirements')
  await expect(page.locator('#stops [aria-current]')).toHaveText('Requirements')
  await expect(page.locator('#stops button')).toHaveCount(10) // 8 stations, gap analysis, end
  await expect(page.locator('#count')).toHaveText('01 / 10')
  await expect(page.getByRole('button', { name: /Start/ })).toHaveCount(0)
  await expect(page.locator('#map [data-stop="requirements"].here')).toHaveCount(1)
  await expect(page.locator('#foot .panel.on')).toHaveCount(1)
  await page.locator('#play').click()
  await expect(page.locator('#play')).toHaveText('Pause')
  await page.locator('#play').click()
  await expect(page.locator('#play')).toHaveText('Play')
  for (const old of ['#start', '#route.2']) {
    await page.goto(`${URL}${old}`) // old links still open the presentation, on its first slide
    await page.reload()
    expect(await hash(page)).toBe('#requirements')
  }
})

test('Play goes through every slide to the end and can play again', async ({ page }) => {
  await page.clock.install()
  await page.goto(URL)
  await page.locator('#play').click()
  const seen = new Set()
  for (let i = 0; i < 400 && (await page.locator('#play').textContent()) === 'Pause'; i++) {
    seen.add(await hash(page))
    await page.clock.runFor(1500)
  }
  seen.add(await hash(page))
  expect(seen.size).toBe(25) // eight stations with 3 steps, gap analysis, end; Play starts by moving on from the first
  expect(await hash(page)).toBe('#end')
  await page.getByRole('button', { name: 'Play again' }).click()
  expect(await hash(page)).toBe('#requirements')
  await page.clock.runFor(10000)
  expect(await hash(page)).toBe('#requirements.2')
})

test('Next and Back, keys, station names and the map', async ({ page }) => {
  await page.goto(URL)
  await expect(page.locator('#prev')).toBeDisabled()
  const way = [await hash(page)]
  while (await page.locator('#next').isEnabled()) {
    await page.locator('#next').click()
    way.push(await hash(page))
  }
  expect(way).toHaveLength(26)
  for (const h of way.slice(0, -1).reverse()) {
    await page.locator('#prev').click()
    expect(await hash(page)).toBe(h)
  }
  for (const [key, h] of [['ArrowRight', '#requirements.2'], ['PageDown', '#requirements.3'], ['ArrowLeft', '#requirements.2'], ['End', '#end'], ['Home', '#requirements']]) {
    await page.keyboard.press(key)
    expect(await hash(page)).toBe(h)
  }
  await page.locator('#stops').getByRole('button', { name: 'Adopt' }).click()
  await expect(page.locator('h1')).toContainText('Adopt')
  await expect.poll(() => trainAt(page)).toBeCloseTo(6.11, 1) // the train stands a little after the station, so it does not cover it
  await page.locator('#stops').getByRole('button', { name: 'End' }).click()
  await page.waitForTimeout(2000)
  await page.locator('#map [data-stop="test"] .dot').click()
  expect(await hash(page)).toBe('#test')
})

test('the gap analysis filters and scrolls with the keyboard', async ({ page }) => {
  await page.goto(`${URL}#analysis`)
  await page.keyboard.press('Space')
  await expect.poll(() => page.locator('#stage').evaluate((s) => s.scrollTop)).toBeGreaterThan(100)
  await page.getByRole('button', { name: 'Still open (3)' }).click()
  await expect(page.locator('tbody tr')).toHaveCount(3)
})

test('on a phone the station names are reachable and nothing is wider than the screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 })
  await page.goto(URL)
  for (const name of ['Test', 'Run', 'Gap analysis', 'End', 'Requirements']) {
    await page.locator('#stops').getByRole('button', { name, exact: true }).click()
    await expect(page.locator('#stops [aria-current]')).toBeInViewport()
    expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.getElementById('stage').scrollWidth))).toBeLessThanOrEqual(375)
  }
})

test('each station links to the app that helps there, the end only to QuickDev', async ({ page, request }) => {
  const apps = { requirements: 'QuickDev Testing', design: 'TechGen', build: 'QuickDev', review: 'QuickDev Review', test: 'QuickDev Testing', golive: 'QuickDev Go-live', adopt: 'QuickDev Design', run: null, end: 'QuickDev' }
  await page.goto(URL)
  for (const [stop, app] of Object.entries(apps)) {
    await page.locator(`#stops [data-stop="${stop}"]`).click()
    if (stop !== 'end') for (let i = 0; i < 2; i++) await page.locator('#next').click()
    const link = page.locator('#foot a')
    await expect(link).toHaveText(app ? [`Open ${app}`] : [])
    if (!app) continue
    const html = await (await request.get(await link.evaluate((a) => a.href))).text()
    expect(html).toMatch(new RegExp(`<title>${app}`))
  }
  await page.locator('#stops [data-stop="review"]').click()
  await page.locator('#next').click()
  await page.locator('#play').click()
  const [tab] = await Promise.all([page.waitForEvent('popup'), page.locator('#foot a').click()])
  expect(tab.url()).toContain('/quickreview/')
  await expect(page.locator('#play')).toHaveText('Play') // the presentation waits
  expect(await hash(page)).toBe('#review.3')
})

test('the theme switch changes the page and is remembered', async ({ page }) => {
  await page.goto(`${URL}#review.3`)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light') // light is the default
  await page.getByRole('button', { name: 'Switch to the dark theme' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.keyboard.press('t')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.locator('#count')).toHaveText('04 / 10')
  await expect(page.locator('#foot .panel.on')).toHaveCount(3)
})

test('Settings adds, changes and removes a need, edits a slide, and resets', async ({ page }) => {
  await page.goto(`${URL}#analysis`)
  await expect(page.locator('tbody tr')).toHaveCount(20)
  const dlg = page.locator('dialog.settings')
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(dlg.locator('.need')).toHaveCount(20)
  await dlg.getByRole('button', { name: '+ Add a need' }).click()
  const added = dlg.locator('.need').last()
  await page.keyboard.type('Our new need, typed with t and s') // keys of the presentation must not fire while typing
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await added.getByLabel('Result').selectOption('covered')
  await added.getByLabel('We add').fill('A new tool')
  await added.getByLabel('Add a source').selectOption({ label: 'CAP documentation: cds lint' })
  await expect(added.locator('.src-chip')).toHaveText(['CAP documentation: cds lint✕'])
  await dlg.getByRole('button', { name: 'Save and apply' }).click()

  await expect(page.locator('h1')).toContainText('We close 7 of 13 gaps')
  await expect(page.locator('tbody tr')).toHaveCount(21)
  await expect(page.locator('tbody tr').last()).toContainText('Our new need, typed with t and s')
  await expect(page.locator('tbody tr').last()).toContainText('CAP documentation: cds lint')
  await expect(page.locator('#settings')).toHaveClass(/active/)

  await page.getByRole('button', { name: 'Settings' }).click()
  await dlg.getByPlaceholder('Find a need').fill('typed with')
  await expect(dlg.locator('.need')).toHaveCount(1)
  await dlg.locator('.need').getByRole('button', { name: 'Remove', exact: true }).click()
  await dlg.getByRole('tab', { name: 'Stations' }).click()
  await dlg.getByRole('button', { name: /Review/ }).click()
  await dlg.getByLabel('Slide title').fill('Review, checked against your rules')
  await dlg.getByRole('button', { name: 'Save and apply' }).click()
  await expect(page.locator('tbody tr')).toHaveCount(20)
  await page.locator('#stops').getByRole('button', { name: 'Review' }).click()
  await expect(page.locator('h1')).toHaveText('Review, checked against your rules')

  await page.getByRole('button', { name: 'Settings' }).click()
  await dlg.getByRole('tab', { name: 'General' }).click()
  await dlg.getByRole('button', { name: 'Reset to the original' }).click()
  await dlg.getByRole('button', { name: 'Click again to reset' }).click()
  await expect(page.locator('h1')).toContainText('the client’s own rules')
  await expect(page.locator('#settings')).not.toHaveClass(/active/)
})

test('Settings: Escape with unsaved changes keeps the panel, Cancel drops them', async ({ page }) => {
  await page.goto(`${URL}#analysis`)
  const dlg = page.locator('dialog.settings')
  await page.getByRole('button', { name: 'Settings' }).click()
  await dlg.locator('.need').first().getByRole('button', { name: 'Remove', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(dlg).toBeVisible()
  await expect(dlg.locator('.set-msg')).toContainText('unsaved changes')
  await dlg.getByRole('button', { name: 'Cancel' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.locator('tbody tr')).toHaveCount(20)
})

test('the logo leads back to the first station', async ({ page }) => {
  await page.goto(`${URL}#test.2`)
  await page.getByRole('link', { name: 'Back to the first station' }).click()
  await expect.poll(() => hash(page)).toBe('#requirements')
  await expect(page.locator('h1')).toContainText('Requirements')
})
