// The SAPUI5 designer and QuickTest on a phone (390 x 844, touch): nothing runs out of the screen, the header keeps only icons, the
// tiles are two in a row, the files of the workspace are above the editor, the project card of QuickTest fits. The UI5 runtime comes
// from the CDN, so this needs internet. Each test makes its own project and removes it afterwards.
import { test, expect } from '@playwright/test'
import { readinessProject } from '../helpers/readiness-project.js'

const T = '/odata/v4/tour'
const Q = '/odata/v4/qtest'
const DESIGNER = '/designer-ui5/index.html'
const QUICKTEST = '/quicktest/index.html'
const WIDTH = 390

test.use({ viewport: { width: WIDTH, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })

const id = (page, suffix) => page.locator(`[id$="${suffix}"]`)
const box = async (locator) => (await locator.first().boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 }

/** The page can be scrolled sideways when something is wider than the screen. */
const sideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)

async function seed(request, name, files = true) {
  const project = await (await request.post(`${T}/Projects`, { data: { name } })).json()
  if (files)
    await request.post(`${T}/importSources`, {
      data: { projectID: project.ID, files: readinessProject(), replace: true },
    })
  return project
}
const remove = (request, project) => request.delete(`${T}/Projects(${project.ID})`)

test.describe('mobile: the SAPUI5 designer', () => {
  test('the header, the project page, the feature switch and the tiles fit a phone', async ({ page, request }) => {
    const project = await seed(request, `Mobile designer ${Date.now()}`)
    try {
      await page.goto(`${DESIGNER}#/`)
      await expect(page.locator('.sapMPage').first()).toBeVisible({ timeout: 60_000 })
      // the header: the tagline and the text of the buttons are gone, the icons stay
      await expect(page.locator('.tourdTagline')).toBeHidden()
      await expect(id(page, 'paletteButton')).toBeVisible()
      expect((await box(id(page, 'paletteButton'))).width).toBeLessThan(60)
      expect(await sideScroll(page)).toBeLessThanOrEqual(1)

      await page.goto(`${DESIGNER}#/projects/${project.ID}?tab=readiness`)
      await expect(id(page, 'tileVerified')).toBeVisible({ timeout: 60_000 })
      expect(await sideScroll(page)).toBeLessThanOrEqual(1)

      // the three features fit the width of the screen
      const switchBox = await box(id(page, 'featureSwitch'))
      expect(switchBox.x).toBeGreaterThanOrEqual(0)
      expect(switchBox.x + switchBox.width).toBeLessThanOrEqual(WIDTH + 1)
      const buttons = page.locator('.tourdFeatureSwitch .sapMSegBBtn')
      await expect(buttons).toHaveCount(3)
      for (let i = 0; i < 3; i++) {
        const b = await box(buttons.nth(i))
        expect(b.x + b.width, `feature ${i}`).toBeLessThanOrEqual(WIDTH + 1)
      }

      // the tiles: two in a row
      const first = await box(id(page, 'tileVerified'))
      const second = await box(id(page, 'tileAttention'))
      const third = await box(id(page, 'tileOpen'))
      expect(Math.abs(first.y - second.y)).toBeLessThan(2)
      expect(second.x).toBeGreaterThan(first.x + first.width - 2)
      expect(third.y).toBeGreaterThan(first.y + first.height - 2)
      expect(second.x + second.width).toBeLessThanOrEqual(WIDTH + 1)

      // the other features and their tabs, without a sideways scroll
      for (const tab of ['cutover', 'checklist', 'sources']) {
        await page.goto(`${DESIGNER}#/projects/${project.ID}?tab=${tab}`)
        await expect(id(page, 'tabs')).toBeVisible({ timeout: 60_000 })
        await page.waitForTimeout(800)
        expect(await sideScroll(page), tab).toBeLessThanOrEqual(1)
      }
    } finally {
      await remove(request, project)
    }
  })

  test('the checklist rows keep the name readable, and the workspace puts the files above the editor', async ({
    page,
    request,
  }) => {
    const project = await seed(request, `Mobile lists ${Date.now()}`)
    try {
      await request.post(`${T}/scanReadiness`, { data: { projectID: project.ID } })
      await page.goto(`${DESIGNER}#/projects/${project.ID}?tab=checklist`)
      const rows = id(page, 'rItems').locator('li.tourdRRow')
      await expect(rows.first()).toBeVisible({ timeout: 60_000 })
      // the answer is an icon: the status text does not push the name aside
      await expect(rows.first().locator('.tourdRRowStatus .sapMObjStatusText')).toBeHidden()
      const main = await box(rows.first().locator('.tourdRRowMain'))
      expect(main.width).toBeGreaterThan(120)
      expect((await box(rows.first())).x + (await box(rows.first())).width).toBeLessThanOrEqual(WIDTH + 1)

      // a check opens in place of the list (there is no room beside it), and closing it brings the list back
      await rows.first().click()
      await expect(id(page, 'rDetail')).toBeVisible()
      await expect(id(page, 'rItems')).toBeHidden()
      expect((await box(id(page, 'rDetail'))).x + (await box(id(page, 'rDetail'))).width).toBeLessThanOrEqual(WIDTH + 1)
      await id(page, 'rDetail').getByRole('button', { name: 'Close' }).click()
      await expect(id(page, 'rItems')).toBeVisible()
      await expect(id(page, 'rDetail')).toBeHidden()

      // the workspace: files on top, the editor below, no full screen button
      await page.goto(`${DESIGNER}#/projects/${project.ID}?tab=sources`)
      await expect(id(page, 'wsSplitter')).toBeVisible({ timeout: 60_000 })
      await expect(id(page, 'fullScreen')).toBeHidden()
      const side = await box(page.locator('.tourdWsSide'))
      const editor = await box(page.locator('.tourdWsMain, .tourdWsEmpty').first())
      expect(side.width).toBeGreaterThan(WIDTH - 60)
      expect(editor.y).toBeGreaterThanOrEqual(side.y + side.height - 2)
      expect(await sideScroll(page)).toBeLessThanOrEqual(1)
    } finally {
      await remove(request, project)
    }
  })

  test('the cutover runbook fits a phone: plans, tasks, the detail below the list', async ({ page, request }) => {
    const project = await seed(request, `Mobile cutover ${Date.now()}`)
    try {
      await request.post(`${T}/scanReadiness`, { data: { projectID: project.ID } })
      await request.post(`${T}/createCutoverPlan`, { data: { projectID: project.ID, name: 'Rehearsal 1', fromReadiness: true } })
      await page.goto(`${DESIGNER}#/projects/${project.ID}?tab=runbook`)
      await expect(id(page, 'rbPlan')).toBeVisible({ timeout: 60_000 })
      await expect(id(page, 'rbHeroTitle')).toBeVisible()
      expect(await sideScroll(page)).toBeLessThanOrEqual(1)
      const row = id(page, 'rbTasks').locator('li.tourdRRow').first()
      await row.scrollIntoViewIfNeeded()
      await row.click()
      // the task opens in place of the list, with its owner, minutes and steps
      await expect(id(page, 'rbDetail')).toBeVisible()
      await expect(id(page, 'rbTasks')).toBeHidden()
      const detail = await box(id(page, 'rbDetail'))
      expect(detail.x + detail.width).toBeLessThanOrEqual(WIDTH + 1)
      expect(await sideScroll(page)).toBeLessThanOrEqual(1)
      await id(page, 'rbDetail').getByRole('button', { name: 'Close' }).click()
      await expect(id(page, 'rbTasks')).toBeVisible()
    } finally {
      await remove(request, project)
    }
  })
})

test.describe('mobile: QuickTest', () => {
  test('the project list and the project page fit a phone', async ({ page, request }) => {
    const project = await seed(request, `Mobile QuickTest ${Date.now()}`, false)
    try {
      const req = JSON.parse(
        (await (await request.post(`${Q}/saveRequirement`, { data: { projectID: project.ID, data: JSON.stringify({ title: 'A buyer can create an order' }) } })).json()).value,
      )
      await request.post(`${Q}/saveCase`, {
        data: { projectID: project.ID, data: JSON.stringify({ title: 'Create an order', steps: [{ action: 'Open the app' }], requirements: [req.ID] }) },
      })
      await page.goto(`${QUICKTEST}#/`)
      await expect(page.getByText(project.name).first()).toBeVisible({ timeout: 60_000 })
      await expect(page.locator('.qtTagline')).toBeHidden()
      // every card is inside the screen: the delete icon is reachable
      const card = page.locator('li.qtProjectItem', { hasText: project.name }).first()
      const c = await box(card)
      expect(c.x + c.width).toBeLessThanOrEqual(WIDTH + 1)
      expect(await sideScroll(page)).toBeLessThanOrEqual(1)

      await page.goto(`${QUICKTEST}#/p/${project.ID}?tab=dashboard`)
      await expect(id(page, 'projectName')).toBeVisible({ timeout: 60_000 })
      // the name is not squeezed to a letter a line by the buttons next to it
      expect((await box(id(page, 'projectName'))).width).toBeGreaterThan(120)
      expect(await sideScroll(page)).toBeLessThanOrEqual(1)

      for (const tab of ['requirements', 'cases', 'runs', 'matrix', 'setup']) {
        await page.goto(`${QUICKTEST}#/p/${project.ID}?tab=${tab}`)
        await expect(id(page, 'projectName')).toBeVisible({ timeout: 60_000 })
        await page.waitForTimeout(700)
        expect(await sideScroll(page), tab).toBeLessThanOrEqual(1)
      }
    } finally {
      await remove(request, project)
    }
  })
})
