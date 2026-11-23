import cds from '@sap/cds'
import { describe, it, expect, beforeAll } from 'vitest'
import { readinessProject } from '../helpers/readiness-project.js'

const { GET, POST, DELETE } = cds.test(import.meta.dirname + '/../..')
const BASE = '/odata/v4/tour'
const fails = (p) =>
  p.then(
    (r) => ({ status: r.status, message: 'unexpected success' }),
    (e) => ({ status: e.response?.status, message: e.response?.data?.error?.message ?? e.message }),
  )
const json = async (path) => JSON.parse((await GET(`${BASE}${path}`)).data.value)
const tasksOf = async (planID) =>
  (await GET(`${BASE}/CutoverTasks?$filter=plan_ID eq ${planID}&$orderby=seq`)).data.value
const logOf = async (planID) =>
  (await GET(`${BASE}/CutoverLog?$filter=plan_ID eq ${planID}&$orderby=createdAt`)).data.value
const overview = (projectID) => json(`/cutoverOverview(projectID=${projectID})`)
const report = (planID) => json(`/cutoverPlan(planID=${planID})`)
const newPlan = async (projectID, extra = {}) =>
  (await POST(`${BASE}/createCutoverPlan`, { projectID, name: 'Rehearsal 1', ...extra })).data
const update = (taskID, patch) => POST(`${BASE}/updateCutoverTask`, { taskID, ...patch })

describe('cutover: the runbook of a project', () => {
  let projectID
  let plan

  beforeAll(async () => {
    projectID = (await POST(`${BASE}/Projects`, { name: `Cutover ${Math.random()}` })).data.ID
    await POST(`${BASE}/importSources`, { projectID, files: readinessProject(), replace: true })
    await POST(`${BASE}/scanReadiness`, { projectID })
  })

  it('describes phases, statuses and plan types for the designer', async () => {
    const meta = await json('/cutoverMeta()')
    expect(meta.phases.map((p) => p.id)).toEqual([
      'prepare',
      'freeze',
      'execute',
      'post',
      'verify',
      'decide',
      'hypercare',
      'rollback',
    ])
    expect(meta.statuses.map((s) => s.id)).toEqual([
      'planned',
      'running',
      'done',
      'blocked',
      'skipped',
    ])
    expect(meta.planTypes.map((t) => t.id)).toEqual(['rehearsal', 'landscape', 'production'])
  })

  it('has no plan at first, and checks what a plan needs', async () => {
    expect((await overview(projectID)).plans).toEqual([])
    expect(await fails(POST(`${BASE}/createCutoverPlan`, { projectID, name: '  ' }))).toMatchObject(
      {
        status: 400,
      },
    )
    expect(
      await fails(POST(`${BASE}/createCutoverPlan`, { projectID, name: 'x', type: 'weekend' })),
    ).toMatchObject({ status: 400 })
    expect(
      await fails(POST(`${BASE}/createCutoverPlan`, { projectID: cds.utils.uuid(), name: 'x' })),
    ).toMatchObject({ status: 404 })
  })

  it('drafts the tasks of a plan from the readiness checklist', async () => {
    plan = await newPlan(projectID, {
      type: 'rehearsal',
      landscape: 'S/4 DEV2',
      plannedStart: '2026-12-01T20:00:00.000Z',
      fromReadiness: true,
    })
    expect(plan).toMatchObject({ name: 'Rehearsal 1', type: 'rehearsal', status: 'draft' })
    const tasks = await tasksOf(plan.ID)
    expect(tasks.length).toBeGreaterThan(30)
    expect(tasks.every((t) => t.origin === 'generated' && t.status === 'planned')).toBe(true)
    expect(tasks.map((t) => t.title)).toContain('Create or update destination S4_DEV')
    const r = await report(plan.ID)
    expect(r.summary.total).toBeGreaterThan(30)
    expect(r.summary.progress).toBe(0)
    expect(r.totalMinutes).toBeGreaterThan(300)
    expect(r.plannedEnd).toMatch(/^2026-12-0[12]T/)
    expect(r.gate.state).toBe('nogo') // nothing in the checklist is confirmed yet
    expect(r.gate.blockerCount).toBeGreaterThan(0)
  })

  it('does not make a task twice when drafted again', async () => {
    const before = (await tasksOf(plan.ID)).length
    const again = JSON.parse(
      (await POST(`${BASE}/draftCutoverTasks`, { planID: plan.ID })).data.value,
    )
    expect(again).toMatchObject({ added: 0, updated: 0, stale: 0 })
    expect((await tasksOf(plan.ID)).length).toBe(before)
  })

  it('keeps what a person wrote, and marks a task whose source is gone', async () => {
    const tasks = await tasksOf(plan.ID)
    const dest = tasks.find((t) => t.title === 'Create or update destination S4_DEV')
    const edited = (await update(dest.ID, { title: 'Create S4_DEV on DEV2', owner: 'Kiran' })).data
    expect(edited).toMatchObject({ title: 'Create S4_DEV on DEV2', owner: 'Kiran', edited: true })

    // the check is answered "not needed": the next draft no longer makes its tasks
    const items = (await GET(`${BASE}/ReadinessItems?$filter=project_ID eq ${projectID}`)).data
      .value
    const item = items.find((i) => i.itemKey === 'config:env:MODE')
    await POST(`${BASE}/checkReadiness`, { itemID: item.ID, status: 'na' })
    const result = JSON.parse(
      (await POST(`${BASE}/draftCutoverTasks`, { planID: plan.ID })).data.value,
    )
    expect(result.stale).toBe(1)
    const after = await tasksOf(plan.ID)
    expect(after.find((t) => t.ID === dest.ID)).toMatchObject({
      title: 'Create S4_DEV on DEV2',
      owner: 'Kiran',
    })
    expect(after.find((t) => t.title === 'Set the environment variable MODE').stale).toBe(true)
  })

  it('times a task when its status changes, and writes the log', async () => {
    const task = (await tasksOf(plan.ID)).find((t) => t.phase === 'freeze')
    const running = (await update(task.ID, { status: 'running' })).data
    expect(running.status).toBe('running')
    expect(running.startedAt).toBeTruthy()
    expect(running.finishedAt).toBeNull()
    const done = (await update(task.ID, { status: 'done' })).data
    expect(done.finishedAt).toBeTruthy()
    expect(done.startedAt).toBe(running.startedAt)
    const back = (await update(task.ID, { status: 'planned' })).data
    expect(back.startedAt).toBeNull()
    const log = await logOf(plan.ID)
    expect(log.map((l) => l.text).filter((t) => t.includes(task.title))).toEqual([
      `${task.title}: Planned → Running`,
      `${task.title}: Running → Done`,
      `${task.title}: Done → Planned`,
    ])
    expect(await fails(update(task.ID, { status: 'finished' }))).toMatchObject({ status: 400 })
    expect(await fails(update(task.ID, { phase: 'later' }))).toMatchObject({ status: 400 })
    expect(await fails(update(task.ID, { title: ' ' }))).toMatchObject({ status: 400 })
    expect(await fails(update(task.ID, { plannedMinutes: -5 }))).toMatchObject({ status: 400 })
  })

  it('lets a task run beside the others, and refuses tasks that wait for each other in a circle', async () => {
    const t = await tasksOf(plan.ID)
    const [a, b] = t.filter((x) => x.phase === 'execute')
    const before = (await report(plan.ID)).totalMinutes
    await update(b.ID, { dependsOn: '[]' }) // starts at the beginning
    expect((await report(plan.ID)).totalMinutes).toBeLessThan(before)
    await update(a.ID, { dependsOn: JSON.stringify([b.ID]) })
    expect(await fails(update(b.ID, { dependsOn: JSON.stringify([a.ID]) }))).toMatchObject({
      status: 409,
    })
    expect(await fails(update(b.ID, { dependsOn: JSON.stringify([b.ID]) }))).toMatchObject({
      status: 400,
    })
    expect(
      await fails(update(b.ID, { dependsOn: JSON.stringify([cds.utils.uuid()]) })),
    ).toMatchObject({ status: 400 })
    await update(a.ID, { dependsOn: 'default' })
    await update(b.ID, { dependsOn: 'default' })
  })

  it('moves a task inside its phase, and adds and removes a task by hand', async () => {
    const t = await tasksOf(plan.ID)
    const exec = t.filter((x) => x.phase === 'execute')
    const [first, second] = exec
    expect(
      (await POST(`${BASE}/moveCutoverTask`, { taskID: second.ID, delta: -1 })).data.value,
    ).toBe(true)
    const after = (await tasksOf(plan.ID)).filter((x) => x.phase === 'execute')
    expect(after[0].ID).toBe(second.ID)
    expect(after[1].ID).toBe(first.ID)
    // the first of a phase cannot go further up
    expect(
      (await POST(`${BASE}/moveCutoverTask`, { taskID: second.ID, delta: -1 })).data.value,
    ).toBe(false)

    const mine = (
      await POST(`${BASE}/addCutoverTask`, {
        planID: plan.ID,
        phase: 'verify',
        title: 'Ask the key user',
      })
    ).data
    expect(mine).toMatchObject({ origin: 'manual', phase: 'verify', status: 'planned' })
    expect(
      await fails(POST(`${BASE}/addCutoverTask`, { planID: plan.ID, phase: 'x', title: 'y' })),
    ).toMatchObject({ status: 400 })
    // a task that waited for it no longer does
    const other = t.find((x) => x.phase === 'decide')
    await update(other.ID, { dependsOn: JSON.stringify([mine.ID]) })
    await POST(`${BASE}/deleteCutoverTask`, { taskID: mine.ID })
    expect((await tasksOf(plan.ID)).some((x) => x.ID === mine.ID)).toBe(false)
    expect((await tasksOf(plan.ID)).find((x) => x.ID === other.ID).dependsOn).toBe('[]')
    expect((await logOf(plan.ID)).some((l) => l.text === 'Task removed: Ask the key user')).toBe(
      true,
    )
    await update(other.ID, { dependsOn: 'default' })
  })

  it('starts and finishes a plan, and records the decision', async () => {
    const running = (
      await POST(`${BASE}/setCutoverPlanStatus`, { planID: plan.ID, status: 'running' })
    ).data
    expect(running.startedAt).toBeTruthy()
    const nogo = (
      await POST(`${BASE}/decideCutover`, {
        planID: plan.ID,
        decision: 'nogo',
        note: 'S4_DEV not reachable',
      })
    ).data
    expect(nogo).toMatchObject({ decision: 'nogo', decisionNote: 'S4_DEV not reachable' })
    expect(nogo.decidedAt).toBeTruthy()
    const done = (await POST(`${BASE}/setCutoverPlanStatus`, { planID: plan.ID, status: 'done' }))
      .data
    expect(done.finishedAt).toBeTruthy()
    expect((await report(plan.ID)).actualMinutes).toBeGreaterThanOrEqual(0)
    expect(
      await fails(POST(`${BASE}/setCutoverPlanStatus`, { planID: plan.ID, status: 'later' })),
    ).toMatchObject({ status: 400 })
    expect(
      await fails(POST(`${BASE}/decideCutover`, { planID: plan.ID, decision: 'maybe' })),
    ).toMatchObject({ status: 400 })
    const cleared = (await POST(`${BASE}/decideCutover`, { planID: plan.ID, decision: '' })).data
    expect(cleared.decision).toBeNull()
    const text = (await logOf(plan.ID)).map((l) => l.text)
    expect(text).toEqual(
      expect.arrayContaining([
        'Plan: Draft → Running',
        'Decision: No-go',
        'Plan: Running → Finished',
        'Decision withdrawn',
      ]),
    )
  })

  it('copies a plan, with what the rehearsal showed as the new planned times', async () => {
    const tasks = await tasksOf(plan.ID)
    const t = tasks.find((x) => x.phase === 'execute' && x.plannedMinutes === 20)
    // the rehearsal: this task took 45 minutes
    await update(t.ID, { owner: 'Kiran' })
    await cds.run(
      cds.ql
        .UPDATE('tourd.CutoverTasks')
        .set({
          status: 'done',
          startedAt: '2026-12-01T20:00:00.000Z',
          finishedAt: '2026-12-01T20:45:00.000Z',
        })
        .where({ ID: t.ID }),
    )
    const copy = await newPlan(projectID, {
      name: 'Rehearsal 2',
      copyFrom: plan.ID,
      useActuals: true,
    })
    expect(copy).toMatchObject({ copiedFrom: plan.ID, status: 'draft', startedAt: null })
    const copied = await tasksOf(copy.ID)
    expect(copied.length).toBe(tasks.length)
    const same = copied.find((x) => x.title === t.title)
    expect(same).toMatchObject({
      plannedMinutes: 45,
      owner: 'Kiran',
      status: 'planned',
      startedAt: null,
    })
    // a copy keeps the dependencies between its own tasks
    expect(copied.every((x) => x.plan_ID === copy.ID)).toBe(true)
    // without "use the actual times" the planned times stay
    const plain = await newPlan(projectID, { name: 'Rehearsal 3', copyFrom: plan.ID })
    expect((await tasksOf(plain.ID)).find((x) => x.title === t.title).plannedMinutes).toBe(20)
    expect(await fails(newPlan(projectID, { copyFrom: cds.utils.uuid() }))).toMatchObject({
      status: 404,
    })
  })

  it('lists several plans of a project, and the readiness gate', async () => {
    const o = await overview(projectID)
    expect(o.plans.length).toBe(3)
    expect(o.plans[0].plan.name).toBe('Rehearsal 3') // newest first
    expect(o.plans.every((p) => p.summary.total > 30)).toBe(true)
    expect(o.gate.state).toBe('nogo')
  })

  it('updates the plan and removes it with its tasks and log', async () => {
    const renamed = (
      await POST(`${BASE}/updateCutoverPlan`, {
        planID: plan.ID,
        name: 'Production',
        type: 'production',
        landscape: 'PRD',
        clearStart: true,
      })
    ).data
    expect(renamed).toMatchObject({
      name: 'Production',
      type: 'production',
      landscape: 'PRD',
      plannedStart: null,
    })
    expect(
      await fails(POST(`${BASE}/updateCutoverPlan`, { planID: plan.ID, type: 'x' })),
    ).toMatchObject({ status: 400 })
    expect((await POST(`${BASE}/deleteCutoverPlan`, { planID: plan.ID })).data.value).toBe(true)
    expect(await tasksOf(plan.ID)).toEqual([])
    expect(await logOf(plan.ID)).toEqual([])
    expect((await overview(projectID)).plans.length).toBe(2)
  })

  it('goes with the project when the project is deleted', async () => {
    await DELETE(`${BASE}/Projects(${projectID})`)
    const left = await cds.run(
      cds.ql.SELECT.from('tourd.CutoverPlans').where({ project_ID: projectID }),
    )
    expect(left).toEqual([])
    const tasks = await cds.run(cds.ql.SELECT.from('tourd.CutoverTasks'))
    expect(tasks).toEqual([])
  })
})
