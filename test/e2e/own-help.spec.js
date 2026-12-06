// QuickDev has help of its own, written like the help of any other UI5 app: a Help button in the QuickDev header, a panel at the side
// of the app (the app makes room for it, nothing is covered) with the topics of the screen the user is on, a ? badge on each control.
// Each area brings its own help (Design and Go-live the designer's, Testing QuickTest's). The UI5 runtime comes from the CDN, so this
// needs internet.
import { test, expect } from '@playwright/test'

const T = '/odata/v4/tour'

test.describe('the help of QuickDev itself', () => {
  test('the designer: the Help button opens the topics of the screen at the side, a topic explains the control', async ({ page, request }) => {
    const project = await (await request.post(`${T}/Projects`, { data: { name: `Own help ${Date.now()}` } })).json()
    try {
      await page.goto(`/quickdev/index.html#/p/${project.ID}/files`)
      await expect(page.getByText('Upload your app to see its files here.')).toBeVisible({ timeout: 60_000 })
      // the button is in the header; no round ? floats over the app
      const button = page.locator('[id$="--helpButton"]')
      await expect(button).toBeVisible({ timeout: 60_000 })
      await expect(button).toContainText('Help')
      await expect(page.locator('.tourd-help-toggle')).toBeHidden()
      await expect(page.locator('.tourd-help-panel')).toBeHidden()
      await button.click()
      await expect(page.locator('.tourd-help-panel')).toBeVisible()
      await expect(page.locator('.tourd-help-panel')).toContainText('QuickDev help')
      await expect(button).toHaveAttribute('aria-pressed', 'true')

      // the app makes room: the whole shell, the header with its buttons included, ends where the panel starts
      const panel = await page.locator('.tourd-help-panel').boundingBox()
      for (const sel of ['.sapTntToolPage', '.sapTntToolHeader', '[id$="--agentButton"]', '[id$="--helpButton"]']) {
        const box = await page.locator(sel).first().boundingBox()
        expect(box.x + box.width, sel).toBeLessThanOrEqual(panel.x + 1)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
      // topics of this screen: the workspace, not those of the cutover tabs
      const items = page.locator('.tourd-help-item')
      await expect(items.filter({ hasText: 'Upload your app' })).toBeVisible()
      await expect(items.filter({ hasText: 'Accept all changes' })).toBeVisible()
      await expect(items.filter({ hasText: 'Start the cutover' })).toHaveCount(0)
      expect(await page.locator('.tourd-help-badge').count()).toBeGreaterThan(8)

      // a topic opens its text next to its control
      await items.filter({ hasText: 'Upload your app' }).click()
      await expect(page.locator('.tourd-help-pop')).toBeVisible()
      await expect(page.locator('.tourd-help-pop')).toContainText('node_modules')

      // search finds a topic by its text
      await page.locator('.tourd-help-search').fill('zip')
      await expect(items.filter({ hasText: 'Upload a zip' })).toBeVisible()
      await expect(items.filter({ hasText: 'Accept all changes' })).toHaveCount(0)

      // the same button closes it, and the app gets its width back
      await page.locator('.tourd-help-search').fill('')
      await button.click()
      await expect(page.locator('.tourd-help-panel')).toBeHidden()
      await expect(button).toHaveAttribute('aria-pressed', 'false')
      const shell = await page.locator('.sapTntToolPage').boundingBox()
      expect(shell.width).toBeGreaterThan(page.viewportSize().width - 2)
    } finally {
      await request.delete(`${T}/Projects(${project.ID})`)
    }
  })

  test('the designer on a phone: the panel opens over the page and closes again', async ({ browser, request }) => {
    const project = await (await request.post(`${T}/Projects`, { data: { name: `Own help phone ${Date.now()}` } })).json()
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const page = await context.newPage()
    try {
      await page.goto(`/quickdev/index.html#/p/${project.ID}/files`)
      // on a phone the Help button is its icon
      const button = page.locator('[id$="--helpButton"]')
      await expect(button).toBeVisible({ timeout: 60_000 })
      expect((await button.boundingBox()).width).toBeLessThan(60)
      await button.click()
      const panel = page.locator('.tourd-help-panel')
      await expect(panel).toBeVisible()
      const box = await panel.boundingBox()
      expect(box.x + box.width).toBeLessThanOrEqual(391)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
      await page.locator('.tourd-help-x').click()
      await expect(panel).toBeHidden()
    } finally {
      await context.close()
      await request.delete(`${T}/Projects(${project.ID})`)
    }
  })

  test('Testing has the help of QuickTest, and the panel follows the area', async ({ page, request }) => {
    const project = await (await request.post(`${T}/Projects`, { data: { name: `Own help QT ${Date.now()}` } })).json()
    try {
      await page.goto(`/quickdev/index.html#/p/${project.ID}/test`)
      await expect(page.getByText('Requirement coverage')).toBeVisible({ timeout: 60_000 })
      await page.locator('[id$="--helpButton"]').click()
      await expect(page.locator('.tourd-help-panel')).toContainText('QuickTest help')
      const panel = await page.locator('.tourd-help-panel').boundingBox()
      const header = await page.locator('.sapTntToolHeader').boundingBox()
      expect(header.x + header.width).toBeLessThanOrEqual(panel.x + 1)
      await expect(page.locator('.tourd-help-item').filter({ hasText: 'Requirement coverage' })).toBeVisible()
      await expect(page.locator('.tourd-help-item').filter({ hasText: 'Upload' }).first()).toBeVisible()

      // another area: the panel stays open and shows the help of that area
      await page.locator('[id$="navList"]').getByText('Files', { exact: true }).click()
      await expect(page.locator('.tourd-help-panel')).toContainText('QuickDev help')
      await expect(page.locator('.tourd-help-item').filter({ hasText: 'Upload your app' })).toBeVisible()
    } finally {
      await request.delete(`${T}/Projects(${project.ID})`)
    }
  })

  test('Home, Review and Settings have help too, and it follows the page', async ({ page, request }) => {
    const project = await (await request.post(`${T}/Projects`, { data: { name: `Own help QR ${Date.now()}` } })).json()
    const items = page.locator('.tourd-help-item')
    try {
      // Home: the shell's own help (header, menu, the project list), no "this page has no help"
      await page.goto('/quickdev/index.html#/')
      await expect(page.locator('[id$="--newProjectButton"]')).toBeVisible({ timeout: 60_000 })
      await page.locator('[id$="--helpButton"]').click()
      await expect(page.locator('.tourd-help-panel')).toContainText('QuickDev help')
      await expect(items.filter({ hasText: 'New project' })).toBeVisible()
      await expect(items.filter({ hasText: 'QuickDev Agent' })).toBeVisible()
      await expect(page.locator('[id$="--helpButton"]')).toHaveAttribute('aria-pressed', 'true')

      // Review of a project without a repository: the panel stays open and shows the topics of the connect form
      await page.goto(`/quickdev/index.html#/p/${project.ID}/review`)
      await expect(items.filter({ hasText: 'Address of the repository' })).toBeVisible({ timeout: 60_000 })
      await expect(items.filter({ hasText: 'New project' })).toHaveCount(0)

      // Settings: the topics of what is on screen (no repository yet: the connect form, no review settings)
      await page.locator('[id$="navList"]').getByText('Settings', { exact: true }).click()
      await expect(items.filter({ hasText: 'Folder in the repository' })).toBeVisible({ timeout: 30_000 })
      await expect(items.filter({ hasText: 'Skip patterns' })).toHaveCount(0)

      // back on Home the shell's help comes back
      await page.goto('/quickdev/index.html#/')
      await expect(items.filter({ hasText: 'New project' })).toBeVisible({ timeout: 30_000 })
    } finally {
      await request.delete(`${T}/Projects(${project.ID})`)
    }
  })
})
