// QuickDev Journey: the cover starts the story instead of showing all of it, and every way through the slides works.
import { test, expect } from '@playwright/test'

const URL = '/journey/index.html'
let problems
test.beforeEach(async ({ page }) => {
  problems = []
  await page.route(/:35729/, (r) => r.abort()) // cds watch reloads open pages when a file changes, also in the middle of a test
  page.on('pageerror', (e) => problems.push(e.message))
})
test.afterEach(() => expect(problems).toEqual([]))

const hash = (page) => page.evaluate(() => location.hash)
const trainAt = async (page) => Number(await page.locator('#map .train').getAttribute('data-at'))

test('the cover shows only the first station, and its button starts the ride', async ({ page }) => {
  await page.goto(URL)
  await expect(page.locator('#map .stop')).toHaveCount(1)
  await expect(page.locator('#map [stroke="var(--us)"], #map [stroke="var(--gap)"]')).toHaveCount(0)
  await page.getByRole('button', { name: 'Start the journey' }).click()
  await expect(page.locator('#play')).toHaveText('Pause')
  await expect(page.locator('#stops [aria-current]')).toHaveText('Start') // the overview belongs to Start, it has no name of its own
  await expect(page.locator('#stops button')).toHaveCount(11)
  await expect.poll(() => trainAt(page)).toBe(7)
  await expect(page.locator('#map .stop')).toHaveCount(8)
  await page.locator('#play').click()
  await expect(page.locator('#play')).toHaveText('Play')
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
  expect(seen.size).toBe(29) // route 3, eight stations with 3 steps, gap analysis, end
  expect(await hash(page)).toBe('#end')
  await page.getByRole('button', { name: 'Play again' }).click()
  expect(await hash(page)).toBe('#start')
  await page.clock.runFor(4000)
  expect(await hash(page)).toBe('#route')
})

test('Next and Back, keys, station names and the map', async ({ page }) => {
  await page.goto(URL)
  await expect(page.locator('#prev')).toBeDisabled()
  const way = [await hash(page)]
  while (await page.locator('#next').isEnabled()) {
    await page.locator('#next').click()
    way.push(await hash(page))
  }
  expect(way).toHaveLength(30)
  for (const h of way.slice(0, -1).reverse()) {
    await page.locator('#prev').click()
    expect(await hash(page)).toBe(h)
  }
  for (const [key, h] of [['ArrowRight', '#route'], ['PageDown', '#route.2'], ['ArrowLeft', '#route'], ['End', '#end'], ['Home', '#start']]) {
    await page.keyboard.press(key)
    expect(await hash(page)).toBe(h)
  }
  await page.locator('#stops').getByRole('button', { name: 'Adopt' }).click()
  await expect(page.locator('h1')).toContainText('Adopt')
  await expect.poll(() => trainAt(page)).toBeCloseTo(6.06, 1)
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
  for (const name of ['Test', 'Run', 'Gap analysis', 'End', 'Start']) {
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
