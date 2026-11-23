// The AI actions of the service: explain a readiness check, the retrospective of a plan, the import of a spreadsheet.
// A fake provider answers by the name of the schema the call asks for; the real ones are tested by their own suites.
import cds from '@sap/cds'
import { describe, it, expect, beforeAll } from 'vitest'
import { registerProvider } from '../../srv/lib/llm/provider.js'
import { writeXlsx } from '../../srv/lib/qtest/xlsx.js'
import { readinessProject } from '../helpers/readiness-project.js'

const { GET, POST } = cds.test(import.meta.dirname + '/../..')
const BASE = '/odata/v4/tour'
const fails = (p) =>
  p.then(
    (r) => ({ status: r.status, message: 'unexpected success' }),
    (e) => ({ status: e.response?.status, message: e.response?.data?.error?.message ?? e.message }),
  )
const call = async (name, data) => JSON.parse((await POST(`${BASE}/${name}`, data)).data.value)
const calls = []
let answers = {}
registerProvider({
  id: 'fake-ai',
  label: 'Fake AI',
  isConfigured: () => true,
  defaultModel: () => 'fake-1',
  generate: async () => ({}),
  complete: async (req) => {
    calls.push(req)
    const a = answers[req.schemaName]
    if (a instanceof Error) throw a
    return { text: typeof a === 'string' ? a : JSON.stringify(a), usage: {} }
  },
})
registerProvider({
  id: 'fake-off',
  label: 'Not set up',
  isConfigured: () => false,
  defaultModel: () => null,
  complete: async () => ({}),
})

const sheet = (rows) => Buffer.from(writeXlsx([{ name: 'Runbook', rows }])).toString('base64')

describe('Explain this check', () => {
  let projectID
  let item

  beforeAll(async () => {
    projectID = (await POST(`${BASE}/Projects`, { name: `Explain ${Math.random()}` })).data.ID
    await POST(`${BASE}/importSources`, { projectID, files: readinessProject(), replace: true })
    await POST(`${BASE}/scanReadiness`, { projectID })
    const rows = (await GET(`${BASE}/ReadinessItems?$filter=project_ID eq ${projectID}`)).data.value
    item = rows.find((r) => r.itemKey === 'destinations:destination:S4_DEV')
  })

  it('needs an AI provider that is set up', async () => {
    expect(await fails(POST(`${BASE}/explainReadinessItem`, { itemID: item.ID }))).toMatchObject({
      status: 400,
      message: expect.stringContaining('Choose an AI provider'),
    })
    expect(
      await fails(POST(`${BASE}/explainReadinessItem`, { itemID: item.ID, provider: 'fake-off' })),
    ).toMatchObject({ status: 400, message: expect.stringContaining('not configured') })
    expect(
      await fails(
        POST(`${BASE}/explainReadinessItem`, { itemID: cds.utils.uuid(), provider: 'fake-ai' }),
      ),
    ).toMatchObject({ status: 404 })
  })

  it('explains the check from its facts and the symptom, and keeps the answer on the check', async () => {
    answers = {
      readiness_explanation: {
        summary: 'A destination to the S/4 system.',
        causes: [{ title: 'Wrong host', why: 'Differs per system', check: 'Check Connection' }],
        nextSteps: ['Open the destination'],
        needsInfo: [],
      },
    }
    calls.length = 0
    const out = await call('explainReadinessItem', {
      itemID: item.ID,
      symptom: '403 from $metadata',
      provider: 'fake-ai',
    })
    expect(out).toMatchObject({
      summary: 'A destination to the S/4 system.',
      generator: 'fake-ai',
      model: 'fake-1',
      symptom: '403 from $metadata',
    })
    expect(out.causes[0].title).toBe('Wrong host')
    const user = calls[0].messages[0].content
    expect(user).toContain('- name: S4_DEV')
    expect(user).toContain('403 from $metadata')
    expect(user).toContain('- area: Destinations')
    // kept: a scan and a person's answer do not remove it, and the answer of the person is not touched
    await POST(`${BASE}/scanReadiness`, { projectID })
    const kept = (await GET(`${BASE}/ReadinessItems(${item.ID})`)).data
    expect(JSON.parse(kept.explanation).summary).toBe('A destination to the S/4 system.')
    expect(kept.status).toBe('open')
  })

  it('says what went wrong, and keeps the earlier explanation, when the AI fails', async () => {
    answers = { readiness_explanation: new Error('quota exceeded') }
    expect(
      await fails(POST(`${BASE}/explainReadinessItem`, { itemID: item.ID, provider: 'fake-ai' })),
    ).toMatchObject({ status: 502, message: expect.stringContaining('quota exceeded') })
    answers = { readiness_explanation: 'not json' }
    expect(
      await fails(POST(`${BASE}/explainReadinessItem`, { itemID: item.ID, provider: 'fake-ai' })),
    ).toMatchObject({ status: 502 })
    const kept = (await GET(`${BASE}/ReadinessItems(${item.ID})`)).data
    expect(JSON.parse(kept.explanation).summary).toBe('A destination to the S/4 system.')
  })
})

describe('the retrospective of a plan', () => {
  let projectID
  let plan

  beforeAll(async () => {
    projectID = (await POST(`${BASE}/Projects`, { name: `Retro ${Math.random()}` })).data.ID
    await POST(`${BASE}/importSources`, { projectID, files: readinessProject(), replace: true })
    await POST(`${BASE}/scanReadiness`, { projectID })
    plan = (
      await POST(`${BASE}/createCutoverPlan`, {
        projectID,
        name: 'Rehearsal 1',
        fromReadiness: true,
      })
    ).data
    // a run: one task took 50 minutes (planned 20), one was blocked
    const tasks = (await GET(`${BASE}/CutoverTasks?$filter=plan_ID eq ${plan.ID}`)).data.value
    const slow = tasks.find((t) => t.title === 'Check the database deployment (HDI container)')
    await POST(`${BASE}/setCutoverPlanStatus`, { planID: plan.ID, status: 'running' })
    await cds.run(
      cds.ql
        .UPDATE('tourd.CutoverTasks')
        .set({
          status: 'done',
          startedAt: '2026-12-01T20:00:00.000Z',
          finishedAt: '2026-12-01T20:50:00.000Z',
        })
        .where({ ID: slow.ID }),
    )
    const stuck = tasks.find(
      (t) => t.title === 'Freeze changes and transports in the source system',
    )
    await POST(`${BASE}/updateCutoverTask`, {
      taskID: stuck.ID,
      status: 'blocked',
      note: 'Transport queue is locked',
    })
  })

  it('makes the retrospective from the numbers, without an AI, and keeps it on the plan', async () => {
    const r = await call('runCutoverRetrospective', { planID: plan.ID })
    expect(r).toMatchObject({ generator: 'rules', ai: null, aiError: '' })
    expect(r.facts.overruns.map((o) => o.title)).toEqual([
      'Check the database deployment (HDI container)',
    ])
    expect(r.facts.blocked.map((b) => b.title)).toEqual([
      'Freeze changes and transports in the source system',
    ])
    expect(r.rules.problems.map((p) => p.title)).toContain(
      'Freeze changes and transports in the source system',
    )
    const got = JSON.parse((await GET(`${BASE}/cutoverPlan(planID=${plan.ID})`)).data.value)
    expect(got.retrospective.facts.counts.blocked).toBe(1)
    expect(got.plan.hasRetro).toBe(true)
    expect(got.plan.retrospective).toBeUndefined() // it travels in its own field, not inside the plan
    // the list of plans only says that there is one
    const overview = JSON.parse(
      (await GET(`${BASE}/cutoverOverview(projectID=${projectID})`)).data.value,
    )
    expect(overview.plans[0].plan).toMatchObject({ hasRetro: true })
    expect(overview.plans[0].plan.retrospective).toBeUndefined()
    // and the log says it was made
    const log = (await GET(`${BASE}/CutoverLog?$filter=plan_ID eq ${plan.ID}`)).data.value.map(
      (l) => l.text,
    )
    expect(log).toContain('Retrospective made (from the numbers)')
  })

  it('adds the reading of an AI, which gets the facts and cannot change them', async () => {
    answers = {
      cutover_retrospective: {
        summary: 'The database check was slow.',
        wentWell: [],
        problems: [{ title: 'HDI', what: '50 min', suggestion: 'Plan 50' }],
        changes: ['Plan 50 minutes'],
        risks: [],
      },
    }
    calls.length = 0
    const r = await call('runCutoverRetrospective', { planID: plan.ID, provider: 'fake-ai' })
    expect(r).toMatchObject({ generator: 'fake-ai', model: 'fake-1', aiError: '' })
    expect(r.ai.summary).toBe('The database check was slow.')
    expect(r.facts.overruns[0].delta).toBe(30)
    expect(calls[0].messages[0].content).toContain('Transport queue is locked')
  })

  it('keeps the numbers when the AI fails, and says so', async () => {
    answers = { cutover_retrospective: new Error('model overloaded') }
    const r = await call('runCutoverRetrospective', { planID: plan.ID, provider: 'fake-ai' })
    expect(r).toMatchObject({ generator: 'rules', ai: null })
    expect(r.aiError).toContain('model overloaded')
    expect(r.facts.counts.blocked).toBe(1)
  })

  it('refuses a provider that does not exist or is not set up', async () => {
    expect(
      await fails(POST(`${BASE}/runCutoverRetrospective`, { planID: plan.ID, provider: 'nobody' })),
    ).toMatchObject({ status: 400 })
    expect(
      await fails(
        POST(`${BASE}/runCutoverRetrospective`, { planID: plan.ID, provider: 'fake-off' }),
      ),
    ).toMatchObject({ status: 400 })
    expect(
      await fails(POST(`${BASE}/runCutoverRetrospective`, { planID: cds.utils.uuid() })),
    ).toMatchObject({ status: 404 })
  })
})

describe('importing a spreadsheet runbook', () => {
  let projectID
  const rows = [
    ['#', 'Phase', 'Activity', 'Owner', 'Duration (min)', 'Predecessor'],
    ['1', 'Pre-deployment', 'Create the arrangement', 'Anna', '30', ''],
    ['2', 'Deployment', 'cf deploy', 'Ben', '45', '1'],
    ['3', '', 'Assign roles', 'Anna', '20', '2'],
  ]

  beforeAll(async () => {
    projectID = (await POST(`${BASE}/Projects`, { name: `Import ${Math.random()}` })).data.ID
  })

  it('previews what the sheet would make, and writes nothing', async () => {
    const p = await call('previewCutoverImport', {
      projectID,
      format: 'xlsx',
      content: sheet(rows),
    })
    expect(p).toMatchObject({ sheet: 'Runbook', headerRow: 0, usedAi: false, aiError: '' })
    expect(p.columns).toMatchObject({ no: 0, phase: 1, task: 2, owner: 3, minutes: 4, depends: 5 })
    expect(p.tasks.map((t) => [t.title, t.phase, t.minutes])).toEqual([
      ['Create the arrangement', 'prepare', 30],
      ['cf deploy', 'execute', 45],
      ['Assign roles', 'execute', 20], // no phase in the sheet: Deployment, and it says so
    ])
    expect(p.tasks[2].phaseFrom).toBe('default')
    expect(p.warnings.join(' ')).toMatch(/1 task\(s\) have no phase .* ask an AI/)
    expect(p.totals).toMatchObject({ tasks: 3, minutes: 95, byPhase: { prepare: 1, execute: 2 } })
    const plans = JSON.parse(
      (await GET(`${BASE}/cutoverOverview(projectID=${projectID})`)).data.value,
    ).plans
    expect(plans).toEqual([])
  })

  it('lets the AI sort the tasks that have no phase', async () => {
    answers = { runbook_phases: { phases: [{ i: 0, phase: 'post' }] } }
    const p = await call('previewCutoverImport', {
      projectID,
      format: 'xlsx',
      content: sheet(rows),
      provider: 'fake-ai',
    })
    expect(p.usedAi).toBe(true)
    expect(p.tasks[2]).toMatchObject({ phase: 'post', phaseFrom: 'ai' })
    expect(p.warnings.join(' ')).not.toMatch(/no phase/)
  })

  it('lets the AI find the columns when the headers are not recognised, and takes the columns a person chose', async () => {
    const odd = [
      ['Zeile', 'Aktivität', 'Wer', 'Dauer'],
      ['1', 'Deploy', 'Ben', '10'],
      ['2', 'Test', 'Anna', '5'],
    ]
    const none = Object.fromEntries(
      [
        'no',
        'task',
        'phase',
        'owner',
        'minutes',
        'start',
        'end',
        'depends',
        'detail',
        'rollback',
        'note',
      ].map((f) => [f, -1]),
    )
    answers = {
      runbook_columns: { headerRow: 0, columns: { ...none, no: 0, task: 1, owner: 2, minutes: 3 } },
      runbook_phases: {
        phases: [
          { i: 0, phase: 'execute' },
          { i: 1, phase: 'verify' },
        ],
      },
    }
    const withAi = await call('previewCutoverImport', {
      projectID,
      format: 'xlsx',
      content: sheet(odd),
      provider: 'fake-ai',
    })
    expect(withAi.usedAi).toBe(true)
    expect(withAi.tasks.map((t) => [t.title, t.owner, t.minutes, t.phase])).toEqual([
      ['Deploy', 'Ben', 10, 'execute'],
      ['Test', 'Anna', 5, 'verify'],
    ])
    // without an AI the sheet is not understood, and the person chooses
    const lost = await call('previewCutoverImport', {
      projectID,
      format: 'xlsx',
      content: sheet(odd),
    })
    expect(lost.tasks).toEqual([])
    expect(lost.warnings[0]).toMatch(/No column with the task text/)
    const chosen = await call('previewCutoverImport', {
      projectID,
      format: 'xlsx',
      content: sheet(odd),
      mapping: JSON.stringify({ headerRow: 0, columns: { task: 1, owner: 2, minutes: 3 } }),
    })
    expect(chosen.tasks.map((t) => t.title)).toEqual(['Deploy', 'Test'])
  })

  it('still shows the tasks when the AI fails, and says so', async () => {
    answers = { runbook_phases: new Error('quota') }
    const p = await call('previewCutoverImport', {
      projectID,
      format: 'xlsx',
      content: sheet(rows),
      provider: 'fake-ai',
    })
    expect(p.aiError).toContain('quota')
    expect(p.tasks).toHaveLength(3)
    expect(p.tasks[2].phase).toBe('execute')
  })

  it('refuses a file that is not a runbook, and a mapping that is not valid', async () => {
    expect(
      await fails(
        POST(`${BASE}/previewCutoverImport`, {
          projectID,
          format: 'xlsx',
          content: Buffer.from('x').toString('base64'),
        }),
      ),
    ).toMatchObject({ status: 400 })
    expect(
      await fails(POST(`${BASE}/previewCutoverImport`, { projectID, format: 'pdf', content: '' })),
    ).toMatchObject({ status: 400 })
    expect(
      await fails(
        POST(`${BASE}/previewCutoverImport`, {
          projectID,
          format: 'csv',
          content: 'Task\nA\n',
          mapping: 'nope',
        }),
      ),
    ).toMatchObject({ status: 400 })
    expect(
      await fails(
        POST(`${BASE}/previewCutoverImport`, {
          projectID: cds.utils.uuid(),
          format: 'csv',
          content: 'Task\nA\n',
        }),
      ),
    ).toMatchObject({ status: 404 })
  })

  it('makes the plan from the previewed tasks, with the order of the sheet', async () => {
    const p = await call('previewCutoverImport', {
      projectID,
      format: 'xlsx',
      content: sheet(rows),
    })
    const plan = (
      await POST(`${BASE}/importCutoverRunbook`, {
        projectID,
        name: 'From Excel',
        type: 'rehearsal',
        landscape: 'S/4 DEV2',
        tasks: JSON.stringify(p.tasks),
      })
    ).data
    expect(plan).toMatchObject({ name: 'From Excel', status: 'draft', landscape: 'S/4 DEV2' })
    const tasks = (await GET(`${BASE}/CutoverTasks?$filter=plan_ID eq ${plan.ID}&$orderby=seq`))
      .data.value
    expect(tasks.map((t) => [t.title, t.phase, t.owner, t.plannedMinutes, t.origin])).toEqual([
      ['Create the arrangement', 'prepare', 'Anna', 30, 'imported'],
      ['cf deploy', 'execute', 'Ben', 45, 'imported'],
      ['Assign roles', 'execute', 'Anna', 20, 'imported'],
    ])
    // the predecessors became real ids
    expect(JSON.parse(tasks[1].dependsOn)).toEqual([tasks[0].ID])
    expect(JSON.parse(tasks[2].dependsOn)).toEqual([tasks[1].ID])
    const report = JSON.parse((await GET(`${BASE}/cutoverPlan(planID=${plan.ID})`)).data.value)
    expect(report.totalMinutes).toBe(95)
    const log = (await GET(`${BASE}/CutoverLog?$filter=plan_ID eq ${plan.ID}`)).data.value.map(
      (l) => l.text,
    )
    expect(log).toContain('Plan imported from a spreadsheet (3 tasks)')
  })

  it('checks the tasks again: it trusts nothing the page sends', async () => {
    const ok = { title: 'A', phase: 'execute', minutes: 5 }
    const go = (tasks, extra = {}) =>
      fails(
        POST(`${BASE}/importCutoverRunbook`, {
          projectID,
          name: 'x',
          tasks: JSON.stringify(tasks),
          ...extra,
        }),
      )
    expect(await go([ok], { name: ' ' })).toMatchObject({ status: 400 })
    expect(await go([ok], { type: 'weekend' })).toMatchObject({ status: 400 })
    expect(await go([])).toMatchObject({ status: 400 })
    expect(await go('nope')).toMatchObject({ status: 400 })
    expect(await go([{ ...ok, phase: 'lunch' }])).toMatchObject({
      status: 400,
      message: expect.stringContaining('unknown phase'),
    })
    expect(await go([{ ...ok, title: ' ' }])).toMatchObject({ status: 400 })
    expect(await go([ok], { projectID: cds.utils.uuid() })).toMatchObject({ status: 404 })
    // predecessors that wait for each other in a circle are refused like one made by hand
    const circle = await go([
      { ...ok, dependsOn: [1] },
      { ...ok, title: 'B', dependsOn: [0] },
    ])
    expect(circle).toMatchObject({ status: 409 })
    // a predecessor that does not exist or points to itself is dropped
    const dropped = (
      await POST(`${BASE}/importCutoverRunbook`, {
        projectID,
        name: 'Odd',
        tasks: JSON.stringify([
          { ...ok, dependsOn: [0, 7, -1, 'x'] },
          { ...ok, title: 'B', minutes: 'soon' },
        ]),
      })
    ).data
    const tasks = (await GET(`${BASE}/CutoverTasks?$filter=plan_ID eq ${dropped.ID}&$orderby=seq`))
      .data.value
    expect(JSON.parse(tasks[0].dependsOn)).toEqual([])
    expect(tasks[1].plannedMinutes).toBe(10)
  })
})
