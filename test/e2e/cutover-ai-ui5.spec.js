// The AI helpers of readiness and cutover in the SAPUI5 designer: "Explain this check", the retrospective of a run, and the
// import of a spreadsheet runbook. The browser-test server has no AI key, so the AI parts are shown with the answers of the
// server stubbed (the real answers are covered by test/unit/service-cutover-ai.test.js); everything else runs for real.
import { test, expect } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { writeXlsx } from '../../srv/lib/qtest/xlsx.js'
import { readinessProject } from '../helpers/readiness-project.js'

const BASE = '/odata/v4/tour'
const APP = '/quickdev/index.html'
const at = (project, tab) => `${APP}#/p/${project.ID}/golive?tab=${tab}`

test.use({ viewport: { width: 1500, height: 1100 } })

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

/** Pretends that the server has an AI provider set up. */
const withProvider = (page) =>
  page.route('**/providers()', (r) =>
    r.fulfill({
      json: {
        value: [
          {
            id: 'gemini',
            label: 'Google Gemini',
            configured: true,
            model: 'gemini-x',
            redaction: true,
          },
          {
            id: 'rules',
            label: 'Rule-based (no AI)',
            configured: true,
            model: null,
            redaction: true,
          },
        ],
      },
    }),
  )

test.describe('designer-ui5: AI helpers', () => {
  test('explains a check: offered only when an AI is set up, marked as a suggestion', async ({
    page,
    request,
  }) => {
    const project = await seed(request, `AI explain ${Date.now()}`)
    try {
      // no provider: the check says so and offers nothing to press
      await page.goto(at(project, 'checklist'))
      await expect(id(page, 'rItems').locator('li.tourdRRow').first()).toBeVisible({
        timeout: 60_000,
      })
      await id(page, 'rItems').locator('li.tourdRRow', { hasText: 'S4_DEV' }).first().click()
      await expect(id(page, 'rAiUnavailable')).toBeVisible()
      await expect(id(page, 'rAiExplain')).toBeHidden()

      // with a provider: ask what usually goes wrong, with what the person sees
      await withProvider(page)
      let asked
      await page.route('**/explainReadinessItem', (r) => {
        asked = r.request().postDataJSON()
        return r.fulfill({
          json: {
            value: JSON.stringify({
              summary:
                'A 403 usually means the user lacks an authorization, not that the host is wrong.',
              causes: [
                {
                  title: 'Communication arrangement missing',
                  why: 'No arrangement for the scenario',
                  check: 'Communication Arrangements app',
                },
                {
                  title: 'S_SERVICE missing',
                  why: 'The role has no authorization',
                  check: 'PFCG and SU53',
                },
              ],
              nextSteps: ['Press Check Connection', 'Call $metadata with the same user'],
              needsInfo: ['The first line of the response'],
              symptom: '403 on $metadata',
              generator: 'gemini',
              model: 'gemini-x',
              at: new Date().toISOString(),
            }),
          },
        })
      })
      await page.reload()
      await expect(id(page, 'rItems').locator('li.tourdRRow').first()).toBeVisible({
        timeout: 60_000,
      })
      await id(page, 'rItems').locator('li.tourdRRow', { hasText: 'S4_DEV' }).first().click()
      await expect(id(page, 'rAiExplain')).toBeVisible()
      await expect(id(page, 'rAiResult')).toBeHidden()
      await id(page, 'rAiSymptom').locator('input').fill('403 on $metadata')
      await id(page, 'rAiExplain').click()
      await expect(id(page, 'rAiResult')).toBeVisible()
      await expect(id(page, 'rAiResult')).toContainText('A 403 usually means')
      await expect(id(page, 'rAiResult')).toContainText('1. Communication arrangement missing')
      await expect(id(page, 'rAiResult')).toContainText('2. S_SERVICE missing')
      await expect(id(page, 'rAiResult')).toContainText('Press Check Connection')
      await expect(id(page, 'rAiResult')).toContainText('A suggestion from an AI, not a fact')
      await expect(id(page, 'rAiExplain')).toHaveText(/Ask again/)
      expect(asked).toMatchObject({ symptom: '403 on $metadata', provider: 'gemini' })
      expect(asked.itemID).toBeTruthy()
      // it did not answer the check for the person
      await expect(
        id(page, 'rItems').locator('li.tourdRRow', { hasText: 'S4_DEV' }).first(),
      ).toHaveAttribute('data-status', 'open')
    } finally {
      await remove(request, project)
    }
  })

  test('makes the retrospective of a run from the numbers, and adds the reading of an AI when asked', async ({
    page,
    request,
  }) => {
    const project = await seed(request, `AI retro ${Date.now()}`)
    try {
      const plan = await (
        await request.post(`${BASE}/createCutoverPlan`, {
          data: { projectID: project.ID, name: 'Rehearsal 1', fromReadiness: true },
        })
      ).json()
      const tasks = (
        await (await request.get(`${BASE}/CutoverTasks?$filter=plan_ID eq ${plan.ID}`)).json()
      ).value
      const post = (name, data) => request.post(`${BASE}/${name}`, { data })
      await post('setCutoverPlanStatus', { planID: plan.ID, status: 'running' })
      await post('updateCutoverTask', {
        taskID: tasks.find((t) => t.title.startsWith('Check the database')).ID,
        status: 'blocked',
        note: 'HDI container was not created',
      })
      await post('updateCutoverTask', {
        taskID: tasks.find((t) => t.title.startsWith('Freeze changes')).ID,
        status: 'done',
      })

      // no AI: the numbers need none
      await page.goto(at(project, 'runbook'))
      await expect(id(page, 'rbPlan')).toBeVisible({ timeout: 30_000 })
      await id(page, 'rbViews').getByText('Retrospective').click()
      await expect(id(page, 'rbRetroEmpty')).toBeVisible()
      await expect(id(page, 'rbRetroAi')).toBeHidden()
      await id(page, 'rbRetroRun').click()
      await expect(id(page, 'rbRetro')).toBeVisible({ timeout: 20_000 })
      await expect(id(page, 'rbRetroSummary')).toContainText(
        /Planned .*1 of \d+ tasks done, 1 blocked/,
      )
      await expect(id(page, 'rbRetro')).toContainText(
        'Check the database deployment (HDI container)',
      )
      await expect(id(page, 'rbRetro')).toContainText('HDI container was not created')
      await expect(id(page, 'rbRetroAiBox')).toBeHidden()
      await expect(id(page, 'rbRetroRun')).toHaveText(/Make it again/)

      // kept on the plan: it is still there after a reload, and the log says it was made
      await page.reload()
      await expect(id(page, 'rbPlan')).toBeVisible({ timeout: 30_000 })
      await id(page, 'rbViews').getByText('Retrospective').click()
      await expect(id(page, 'rbRetro')).toBeVisible()
      await id(page, 'rbViews').getByText('Log').click()
      await expect(id(page, 'rbLog')).toContainText('Retrospective made (from the numbers)')

      // with an AI: it reads the same facts and its reading is set apart, marked AI
      let injected = null
      await withProvider(page)
      await page.route('**/cutoverPlan(**', async (r) => {
        const res = await r.fetch()
        const body = await res.json()
        if (injected) {
          const v = JSON.parse(body.value)
          v.retrospective = injected
          body.value = JSON.stringify(v)
        }
        await r.fulfill({ response: res, json: body })
      })
      let asked
      await page.route('**/runCutoverRetrospective', async (r) => {
        asked = r.request().postDataJSON()
        const real = await (
          await request.post(`${BASE}/runCutoverRetrospective`, { data: { planID: plan.ID } })
        ).json()
        injected = JSON.parse(real.value)
        injected.generator = 'gemini'
        injected.ai = {
          summary: 'The run stopped at the database.',
          wentWell: [],
          problems: [
            {
              title: 'HDI',
              what: 'Blocked. Possible cause: no HDI instance.',
              suggestion: 'Create it before deploying.',
            },
          ],
          changes: ['Move the service instance before the deployment'],
          risks: [],
        }
        await r.fulfill({ json: { value: JSON.stringify(injected) } })
      })
      await page.reload()
      await expect(id(page, 'rbPlan')).toBeVisible({ timeout: 30_000 })
      await id(page, 'rbViews').getByText('Retrospective').click()
      await expect(id(page, 'rbRetroAi')).toBeVisible()
      await id(page, 'rbRetroAi').click()
      await id(page, 'rbRetroRun').click()
      await expect(id(page, 'rbRetroAiBox')).toBeVisible({ timeout: 20_000 })
      await expect(id(page, 'rbRetroAiBox')).toContainText('The run stopped at the database.')
      await expect(id(page, 'rbRetroAiBox')).toContainText('Create it before deploying.')
      await expect(id(page, 'rbRetroAiBox')).toContainText('A suggestion from an AI, not a fact')
      expect(asked).toMatchObject({ planID: plan.ID, provider: 'gemini' })

      // the next rehearsal starts from this plan
      await id(page, 'rbRetroNext').click()
      await expect(id(page, 'coPlanName').locator('input')).toHaveValue('Copy of Rehearsal 1')
    } finally {
      await remove(request, project)
    }
  })

  test('imports a runbook from an Excel file: reads it, shows what it would make, then makes the plan', async ({
    page,
    request,
  }, testInfo) => {
    const project = await seed(request, `AI import ${Date.now()}`)
    try {
      const file = testInfo.outputPath('runbook.xlsx')
      writeFileSync(
        file,
        writeXlsx([
          {
            name: 'Runbook',
            rows: [
              ['Cutover runbook S/4 DEV2'],
              [],
              ['#', 'Phase', 'Activity', 'Owner', 'Duration (min)', 'Predecessor', 'Roll-back'],
              [
                '1',
                'Pre-Deployment',
                'Create the communication arrangement',
                'Anna',
                '30',
                '',
                'Delete it',
              ],
              ['2', 'Pre-Deployment', 'Create destination S4_DEV', 'Ben', '1:15', '1', ''],
              [
                '3',
                'Deployment',
                'cf deploy the mtar',
                'Ben',
                '45',
                '1, 2',
                'Redeploy the old mtar',
              ],
              ['4', 'Post deployment', 'Assign role collections', 'Anna', '20', '3', ''],
              ['5', '', 'Tell the users', 'Chris', '10', '4', ''],
            ],
          },
        ]),
      )
      await page.goto(at(project, 'cutover'))
      await id(page, 'coImport').click()
      await expect(id(page, 'coImpAi')).toBeHidden() // no AI set up: nothing to tick
      const chooser = page.waitForEvent('filechooser')
      await id(page, 'coImpChoose').click()
      await (await chooser).setFiles(file)

      // what it found
      await expect(id(page, 'coImpSummary')).toContainText('5 tasks', { timeout: 20_000 })
      await expect(id(page, 'coImpSummary')).toContainText('Pre-deployment 2')
      await expect(id(page, 'coImpSummary')).toContainText('Deployment 2')
      await expect(id(page, 'coImpSummary')).toContainText('Post-deployment 1')
      await expect(id(page, 'coImpSample')).toContainText('Create the communication arrangement')
      await expect(id(page, 'coImpSample')).toContainText('1 h 15 min')
      await expect(id(page, 'coImpSample')).toContainText('waits for #1, #2')
      // the one task without a phase is said to be a guess
      await expect(id(page, 'coImportDialog')).toContainText(
        '1 task(s) have no phase and are put in Deployment',
      )
      await expect(id(page, 'coImpName').locator('input')).toHaveValue('runbook')

      await id(page, 'coImpName').locator('input').fill('Excel runbook')
      await id(page, 'coImpLandscape').locator('input').fill('S/4 DEV2')
      await id(page, 'coImpConfirm').click()

      // the plan is made and opens in the runbook
      await expect(id(page, 'rbPlan')).toBeVisible({ timeout: 30_000 })
      await expect(id(page, 'rbPlanSelect')).toContainText('Excel runbook')
      await expect(id(page, 'rbHeroTitle')).toContainText('0 of 5 tasks done')
      await expect(row(page, 'cf deploy the mtar')).toBeVisible()
      await row(page, 'cf deploy the mtar').click()
      await expect(id(page, 'rbOwner').locator('input')).toHaveValue('Ben')
      await expect(id(page, 'rbRollback').locator('textarea')).toHaveValue('Redeploy the old mtar')
      await expect(id(page, 'rbMinutes').locator('input')).toHaveValue('45')

      const plans = (
        await (await request.get(`${BASE}/CutoverPlans?$filter=project_ID eq ${project.ID}`)).json()
      ).value
      expect(plans).toHaveLength(1)
      const tasks = (
        await (
          await request.get(`${BASE}/CutoverTasks?$filter=plan_ID eq ${plans[0].ID}&$orderby=seq`)
        ).json()
      ).value
      expect(tasks.map((t) => t.origin)).toEqual(Array(5).fill('imported'))
      expect(JSON.parse(tasks[2].dependsOn)).toEqual([tasks[0].ID, tasks[1].ID])
    } finally {
      await remove(request, project)
    }
  })
})
