// The Cutover feature of the SAPUI5 designer: plans (several per project), a runbook drafted from the readiness checklist,
// tasks with owners and times, the go / no-go decision, a copy of a rehearsal, the timeline and the export.
// Each test makes its own project through the API and removes it afterwards.
import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { readinessProject } from '../helpers/readiness-project.js'

const BASE = '/odata/v4/tour'
const APP = '/designer-ui5/index.html'

test.use({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true })

const id = (page, suffix) => page.locator(`[id$="${suffix}"]`)
const row = (page, text) => id(page, 'rbTasks').locator('li.tourdRRow', { hasText: text }).first()

async function seed(request, name) {
  const project = await (await request.post(`${BASE}/Projects`, { data: { name } })).json()
  await request.post(`${BASE}/importSources`, {
    data: { projectID: project.ID, files: readinessProject(), replace: true },
  })
  await request.post(`${BASE}/scanReadiness`, { data: { projectID: project.ID } })
  return project
}
const remove = (request, project) => request.delete(`${BASE}/Projects(${project.ID})`)

test.describe('designer-ui5: cutover', () => {
  test('is a third feature: its own tiles and tabs, and an empty start', async ({
    page,
    request,
  }) => {
    const project = await seed(request, `Cutover switch ${Date.now()}`)
    try {
      await page.goto(`${APP}#/projects/${project.ID}?tab=readiness`)
      await expect(id(page, 'tileVerified')).toBeVisible({ timeout: 60_000 })
      await id(page, 'featureSwitch').getByText('Cutover').click()
      await expect(id(page, 'featureSwitch').locator('.sapMSegBBtnSel')).toContainText('Cutover')
      await expect(id(page, 'tilePlans')).toBeVisible()
      await expect(id(page, 'tileBlockers')).toBeVisible()
      await expect(id(page, 'tabCutover')).toBeVisible()
      await expect(id(page, 'tabRunbook')).toBeVisible()
      await expect(id(page, 'tabChecklist')).toBeHidden()
      await expect(id(page, 'tabRecordings')).toBeHidden()
      await expect(id(page, 'coNoPlans')).toBeVisible()
      // the readiness checks of the project are what could stop a go
      // the readiness checks of the project are what could stop a go: the tile shows how many
      await expect(id(page, 'tileBlockers')).not.toContainText('…')
      await expect(id(page, 'tileBlockers')).not.toContainText(/\b0\b/)
    } finally {
      await remove(request, project)
    }
  })

  test('makes a plan from the readiness checklist, runs tasks, takes a decision and writes the log', async ({
    page,
    request,
  }) => {
    const project = await seed(request, `Cutover run ${Date.now()}`)
    try {
      await page.goto(`${APP}#/projects/${project.ID}?tab=cutover`)
      await id(page, 'coNewPlan').click()
      await id(page, 'coPlanLandscape').locator('input').fill('S/4HANA DEV2')
      await id(page, 'coPlanConfirm').click()

      // the new plan opens in the runbook, with the tasks drafted from the checklist
      await expect(id(page, 'rbPlan')).toBeVisible({ timeout: 30_000 })
      await expect(id(page, 'rbHeroTitle')).toContainText(/^0 of \d+ tasks done/)
      await expect(id(page, 'rbLine')).toContainText('S/4HANA DEV2')
      await expect(row(page, 'Create or update destination S4_DEV')).toBeVisible()
      await expect(id(page, 'rbGate')).toContainText('readiness check')

      // start it, then work a task: start, edit, done
      await id(page, 'rbStart').click()
      await expect(id(page, 'rbStatus')).toContainText('Running')
      const task = row(page, 'Freeze changes and transports')
      await task.getByRole('button', { name: 'Start this task' }).click()
      await expect(task).toHaveAttribute('data-status', 'running')
      await task.click()
      await id(page, 'rbOwner').locator('input').fill('Kiran')
      await id(page, 'rbOwner').locator('input').blur()
      await expect(task).toContainText('Kiran')
      await id(page, 'rbNote').locator('textarea').fill('Transports frozen at 19:55')
      await id(page, 'rbNote').locator('textarea').blur()
      await task.getByRole('button', { name: 'Mark as done' }).click()
      await expect(task).toHaveAttribute('data-status', 'done')
      await expect(id(page, 'rbStatDone')).toContainText('1')
      await expect(id(page, 'rbHeroTitle')).toContainText(/^1 of \d+ tasks done/)

      // a blocked task shows in the numbers
      await row(page, 'Smoke test').getByRole('button', { name: 'Mark as blocked' }).click()
      await expect(id(page, 'rbStatBlocked')).toContainText('1')

      // the decision: no-go, with the reason
      await id(page, 'rbNoGo').click()
      await expect(id(page, 'rbDecisionNote')).toBeVisible()
      await id(page, 'rbDecisionNote').locator('textarea').fill('S4_DEV not reachable')
      await id(page, 'rbDecisionNote').locator('textarea').blur()
      // the note is saved when the field is left: wait for it before the page is reloaded
      await expect
        .poll(async () => {
          const rows = (await (await request.get(`${BASE}/CutoverPlans?$filter=project_ID eq ${project.ID}`)).json()).value
          return rows[0]?.decisionNote
        })
        .toBe('S4_DEV not reachable')

      // everything is kept after a reload
      await page.reload()
      await expect(id(page, 'rbPlan')).toBeVisible({ timeout: 30_000 })
      await expect(id(page, 'rbStatus')).toContainText('Running')
      await expect(id(page, 'rbDecisionNote').locator('textarea')).toHaveValue(
        'S4_DEV not reachable',
      )
      await expect(row(page, 'Freeze changes and transports')).toHaveAttribute(
        'data-status',
        'done',
      )
      await row(page, 'Freeze changes and transports').click()
      await expect(id(page, 'rbNote').locator('textarea')).toHaveValue('Transports frozen at 19:55')
      await expect(id(page, 'rbTimesOfTask')).toContainText('Started')

      // the log has what happened
      await id(page, 'rbViews').getByText('Log').click()
      await expect(id(page, 'rbLog')).toContainText('Planned → Running')
      await expect(id(page, 'rbLog')).toContainText('Decision: No-go')
    } finally {
      await remove(request, project)
    }
  })

  test('puts a task beside the others, adds and removes a task, and shows the timeline', async ({
    page,
    request,
  }) => {
    const project = await seed(request, `Cutover plan ${Date.now()}`)
    try {
      const plan = await (
        await request.post(`${BASE}/createCutoverPlan`, {
          data: { projectID: project.ID, name: 'Rehearsal 1', fromReadiness: true },
        })
      ).json()
      await page.goto(`${APP}#/projects/${project.ID}?tab=runbook`)
      await expect(id(page, 'rbPlan')).toBeVisible({ timeout: 30_000 })
      const before = await id(page, 'rbTimes').innerText()

      // "Check that the XSUAA instance was updated" no longer waits for the task above it: the plan gets shorter
      await row(page, 'Check that the XSUAA instance was updated').click()
      await id(page, 'rbAfterPrevious').click()
      await expect(id(page, 'rbDeps')).toBeVisible()
      await expect(id(page, 'rbTimes')).not.toHaveText(before)
      // and the critical path is now named, because not every task is on it
      await expect(id(page, 'rbTasks').getByText('Critical path').first()).toBeVisible()

      // a task by hand
      await id(page, 'rbAdd').click()
      await id(page, 'coTaskName').locator('input').fill('Ask the key user to test the approval')
      await id(page, 'coTaskConfirm').click()
      await expect(id(page, 'rbDetail')).toBeVisible()
      await expect(row(page, 'Ask the key user')).toBeVisible()
      await id(page, 'rbDeleteTask').click()
      await page.locator('.sapMDialog').getByRole('button', { name: 'Delete' }).click()
      await expect(row(page, 'Ask the key user')).toHaveCount(0)

      // a second draft adds nothing and keeps the edit
      await id(page, 'rbDraft').click()
      await expect(page.locator('.sapMMessageToast')).toContainText('already has every task')

      // the timeline: one bar per task
      await id(page, 'rbViews').getByText('Timeline').click()
      await expect(id(page, 'rbTimelineHtml').locator('.tourdTlBar').first()).toBeVisible()
      expect(await id(page, 'rbTimelineHtml').locator('.tourdTlBar').count()).toBeGreaterThan(20)

      // two tasks that wait for each other are refused
      const tasks = (
        await (
          await request.get(`${BASE}/CutoverTasks?$filter=plan_ID eq ${plan.ID}&$orderby=seq`)
        ).json()
      ).value
      const [a, b] = tasks.filter((t) => t.phase === 'execute')
      // b waits for a (that is the default); a waiting for b would be a circle
      const circle = await request.post(`${BASE}/updateCutoverTask`, {
        data: { taskID: a.ID, dependsOn: JSON.stringify([b.ID]) },
      })
      expect(circle.status()).toBe(409)
    } finally {
      await remove(request, project)
    }
  })

  test('copies a rehearsal into the next plan, exports the runbook and deletes a plan', async ({
    page,
    request,
  }) => {
    const project = await seed(request, `Cutover copy ${Date.now()}`)
    try {
      const first = await (
        await request.post(`${BASE}/createCutoverPlan`, {
          data: { projectID: project.ID, name: 'Rehearsal 1', fromReadiness: true },
        })
      ).json()
      await page.goto(`${APP}#/projects/${project.ID}?tab=cutover`)
      await expect(id(page, 'coPlans').locator('li')).toHaveCount(1, { timeout: 30_000 })
      await expect(id(page, 'coPlans')).toContainText('Rehearsal 1')

      // copy: the dialog offers the plan, and the copy keeps its tasks
      await id(page, 'coPlans').getByRole('button', { name: 'Copy this plan' }).click()
      await expect(id(page, 'coPlanName').locator('input')).toHaveValue('Copy of Rehearsal 1')
      await id(page, 'coPlanName').locator('input').fill('Rehearsal 2')
      await id(page, 'coPlanConfirm').click()
      await expect(id(page, 'rbPlan')).toBeVisible({ timeout: 30_000 })
      await expect(id(page, 'rbPlanSelect')).toContainText('Rehearsal 2')
      await expect(id(page, 'rbHeroTitle')).toContainText(/^0 of \d+ tasks done/)
      await expect(id(page, 'rbHero')).toContainText('Copied from Rehearsal 1')
      const plans = (
        await (await request.get(`${BASE}/CutoverPlans?$filter=project_ID eq ${project.ID}`)).json()
      ).value
      expect(plans.map((p) => p.name).sort()).toEqual(['Rehearsal 1', 'Rehearsal 2'])
      expect(plans.find((p) => p.name === 'Rehearsal 2').copiedFrom).toBe(first.ID)

      // the runbook as an Excel file
      const download = page.waitForEvent('download')
      await id(page, 'rbExport').click()
      await page.getByText('Excel (CSV)').click()
      const file = await download
      expect(file.suggestedFilename()).toBe('rehearsal-2.csv')
      const csv = readFileSync(await file.path(), 'utf8')
      expect(csv.split('\r\n')[0]).toContain('Phase;Task;Owner')
      expect(csv).toContain('Create or update destination S4_DEV')

      // delete the first plan from the list (the newest plan is on top, so the first one is the last row)
      await id(page, 'tabCutover').click()
      await expect(id(page, 'coPlans').locator('li')).toHaveCount(2)
      await expect(id(page, 'coPlans').locator('li').last()).toContainText('Rehearsal 1')
      await id(page, 'coPlans')
        .locator('li')
        .last()
        .getByRole('button', { name: 'Delete plan' })
        .click()
      await page.locator('.sapMDialog').getByRole('button', { name: 'Delete' }).click()
      await expect(id(page, 'coPlans').locator('li')).toHaveCount(1)
      await expect(id(page, 'tilePlans')).toContainText('1')
    } finally {
      await remove(request, project)
    }
  })
})
