// QuickDev on a phone (390 x 844, touch): nothing runs out of the screen, the header keeps only icons, the home page and the
// project dashboard stack, the files of the workspace are above the editor, the testing pages fit. The UI5 runtime comes
// from the CDN, so this needs internet. Each test makes its own project and removes it afterwards.
import { test, expect } from '@playwright/test'
import { readinessProject } from '../helpers/readiness-project.js'

const T = '/odata/v4/tour'
const Q = '/odata/v4/qtest'
const APP = '/quickdev/index.html'
// a page of a project, as QuickDev links it (app/quickdev/util/Areas.js)
const PAGE = { sources: 'files', readiness: 'golive?tab=readiness', checklist: 'golive?tab=checklist', cutover: 'golive?tab=cutover', runbook: 'golive?tab=runbook' }
const at = (project, tab) => `${APP}#/p/${project.ID}/${PAGE[tab] ?? tab}`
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
  test('the header, the home page, the project dashboard and the go-live pages fit a phone', async ({ page, request }) => {
    const project = await seed(request, `Mobile designer ${Date.now()}`)
    try {
      await page.goto(`${APP}#/`)
      await expect(id(page, 'newProjectButton')).toBeVisible({ timeout: 60_000 })
      // the header: the text of the buttons is gone, the icons stay
      for (const button of ['searchButton', 'agentButton']) {
        await expect(id(page, button)).toBeVisible()
        expect((await box(id(page, button))).width, button).toBeLessThan(60)
      }
      expect(await sideScroll(page)).toBeLessThanOrEqual(1)
      // the hero of the home page stacks: nothing in it runs out of the screen
      const out = await page.evaluate((w) => [...document.querySelectorAll('.qdHero *')].filter((e) => e.getBoundingClientRect().right > w + 1).length, WIDTH)
      expect(out).toBe(0)

      // the project dashboard: the stepper and the area cards fit, one card a row
      await page.goto(`${APP}#/p/${project.ID}`)
      await expect(page.locator('.qdStepper')).toBeVisible({ timeout: 60_000 })
      const stepper = await box(page.locator('.qdStepper'))
      expect(stepper.x + stepper.width).toBeLessThanOrEqual(WIDTH + 1)
      const cards = page.locator('.qdAreaCard')
      await expect(cards).toHaveCount(4)
      const [c1, c2] = [await box(cards.nth(0)), await box(cards.nth(1))]
      expect(c2.y).toBeGreaterThan(c1.y + c1.height - 2)
      expect(await sideScroll(page)).toBeLessThanOrEqual(1)

      // the go-live pages and the files, without a sideways scroll
      for (const tab of ['readiness', 'cutover', 'checklist', 'sources']) {
        await page.goto(at(project, tab))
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
      await page.goto(at(project, 'checklist'))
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
      await page.goto(at(project, 'sources'))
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
      await page.goto(at(project, 'runbook'))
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
  test('the project card and the testing pages fit a phone', async ({ page, request }) => {
    const project = await seed(request, `Mobile QuickTest ${Date.now()}`, false)
    try {
      const req = JSON.parse(
        (await (await request.post(`${Q}/saveRequirement`, { data: { projectID: project.ID, data: JSON.stringify({ title: 'A buyer can create an order' }) } })).json()).value,
      )
      await request.post(`${Q}/saveCase`, {
        data: { projectID: project.ID, data: JSON.stringify({ title: 'Create an order', steps: [{ action: 'Open the app' }], requirements: [req.ID] }) },
      })
      await page.goto(`${APP}#/`)
      // every project card is inside the screen
      const card = page.locator('.qdProjCard', { hasText: project.name }).first()
      await expect(card).toBeVisible({ timeout: 60_000 })
      const c = await box(card)
      expect(c.x + c.width).toBeLessThanOrEqual(WIDTH + 1)
      expect(await sideScroll(page)).toBeLessThanOrEqual(1)

      await page.goto(`${APP}#/p/${project.ID}/test`)
      await expect(page.getByText('Requirement coverage')).toBeVisible({ timeout: 60_000 })
      // the title of the page is not squeezed to a letter a line by the buttons next to it
      expect((await box(page.locator('.qdAreaTitle:visible'))).width).toBeGreaterThan(120)
      expect(await sideScroll(page)).toBeLessThanOrEqual(1)

      for (const tab of ['requirements', 'cases', 'runs', 'matrix', 'setup']) {
        await page.goto(`${APP}#/p/${project.ID}/test?tab=${tab}`)
        await expect(page.locator('.qdAreaTitle:visible')).toBeVisible({ timeout: 60_000 })
        await page.waitForTimeout(700)
        expect(await sideScroll(page), tab).toBeLessThanOrEqual(1)
      }
    } finally {
      await remove(request, project)
    }
  })
})
