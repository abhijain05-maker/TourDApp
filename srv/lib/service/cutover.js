// Cutover: the runbook of a move. The pure parts (phases, schedule, drafting) are in srv/lib/cutover; this file keeps them
// in the database. A project has several plans (rehearsals, test landscapes, production); a plan has tasks; a draft from
// the readiness checklist adds tasks and never overwrites one a person edited.
// Handlers are registered on TourService (see tour-service.js).
import cds from '@sap/cds'
import {
  meta,
  schedule,
  sortTasks,
  parseDeps,
  assertSchedulable,
  ScheduleError,
  draftTasks,
  reconcileDraft,
} from '../cutover/index.js'
import {
  PHASE_IDS,
  STATUS_IDS,
  PLAN_TYPE_IDS,
  PLAN_STATUS_IDS,
  DECISION_IDS,
  STATUSES,
  PLAN_STATUSES,
  isOffPlan,
  DECISIONS,
} from '../cutover/catalog.js'
import { retroFacts, retroRules } from '../cutover/retro.js'
import { parseRunbook, applyPhases, MAX_TASKS } from '../cutover/import.js'
import { getProvider } from '../llm/provider.js'
import { writeRetrospective } from '../llm/retro.js'
import { mapColumnsWithAi, classifyPhases } from '../llm/runbook-import.js'
import { scrub } from '../llm/secrets.js'

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql
const LOG = cds.log('tourd')
const uuid = () => cds.utils.uuid()
const now = () => new Date().toISOString()
const label = (list, id) => list.find((x) => x.id === id)?.label ?? id
const MAX_MINUTES = 60 * 24 * 30

const parse = (text, fallback) => {
  try {
    return text ? JSON.parse(text) : fallback
  } catch {
    return fallback
  }
}

/** Numbers of a plan's tasks. Tasks of an off-plan phase (hypercare, rollback) are not part of the progress or the planned time. */
export function summarizeTasks(tasks) {
  const main = tasks.filter((t) => !isOffPlan(t.phase))
  const count = (s) => main.filter((t) => t.status === s).length
  const done = count('done')
  const skipped = count('skipped')
  return {
    total: main.length,
    planned: count('planned'),
    running: count('running'),
    done,
    blocked: count('blocked'),
    skipped,
    progress: main.length ? (done + skipped) / main.length : 0,
    stale: tasks.filter((t) => t.stale).length,
    offPlan: tasks.length - main.length,
    owners: [...new Set(main.map((t) => t.owner).filter(Boolean))].length,
  }
}

/** Whether the readiness checklist lets the cutover go: nothing broken, no high priority check still open. */
export function gateOf(rows) {
  const live = rows.filter((r) => r.present !== false && r.status !== 'na')
  const blocks = (r) =>
    r.status === 'broken' ||
    (r.status !== 'working' &&
      (r.level === 'error' || (r.severity === 'high' && r.status === 'open')))
  const blockers = live.filter(blocks)
  return {
    state: !live.length ? 'unknown' : blockers.length ? 'nogo' : 'go',
    total: live.length,
    working: live.filter((r) => r.status === 'working').length,
    open: live.filter((r) => r.status === 'open').length,
    broken: live.filter((r) => r.status === 'broken').length,
    blockerCount: blockers.length,
    blockers: blockers.slice(0, 8).map((r) => ({
      title: r.title,
      status: r.status,
      severity: r.severity,
      category: r.category,
    })),
  }
}

/** A plan row without the retrospective (it can be long): the list only needs to know that there is one. */
const slim = (plan) => ({ ...plan, retrospective: undefined, hasRetro: !!plan.retrospective })

export function registerCutover(srv, { project, guarded }) {
  const { ReadinessItems, CutoverPlans, CutoverTasks, CutoverLog } = cds.entities('tourd')

  const userOf = (req) => req.user?.id ?? null

  const planOf = async (req, ID) => {
    const plan = await SELECT.one.from(CutoverPlans).where({ ID })
    if (!plan) return req.reject(404, 'Plan not found')
    return plan
  }

  const taskOf = async (req, ID) => {
    const task = await SELECT.one.from(CutoverTasks).where({ ID })
    if (!task) return req.reject(404, 'Task not found')
    return task
  }

  const tasksOf = (planID) => SELECT.from(CutoverTasks).where({ plan_ID: planID })

  const addLog = (planID, text, task) =>
    INSERT.into(CutoverLog).entries({
      ID: uuid(),
      plan_ID: planID,
      taskID: task?.ID ?? null,
      taskTitle: task ? String(task.title).slice(0, 300) : null,
      text: String(text).slice(0, 500),
    })

  const gate = async (projectID) =>
    gateOf(
      await SELECT.from(ReadinessItems)
        .columns('title', 'category', 'status', 'level', 'severity', 'present')
        .where({ project_ID: projectID }),
    )

  /** The schedule of a list of tasks, or null (and the reason) when they wait for each other in a circle. */
  const scheduleOf = (tasks) => {
    try {
      return { ...schedule(tasks), error: null }
    } catch (e) {
      if (e instanceof ScheduleError) return { items: [], totalMinutes: 0, error: e.message }
      throw e
    }
  }

  const plannedEnd = (plan, totalMinutes) =>
    plan.plannedStart && totalMinutes
      ? new Date(new Date(plan.plannedStart).getTime() + totalMinutes * 60_000).toISOString()
      : null

  const actualMinutes = (plan) =>
    plan.startedAt && plan.finishedAt
      ? Math.max(0, Math.round((new Date(plan.finishedAt) - new Date(plan.startedAt)) / 60_000))
      : null

  const stats = (plan, tasks) => {
    const sched = scheduleOf(tasks)
    return {
      summary: summarizeTasks(tasks),
      totalMinutes: sched.totalMinutes,
      plannedEnd: plannedEnd(plan, sched.totalMinutes),
      actualMinutes: actualMinutes(plan),
      scheduleError: sched.error,
    }
  }

  /** Adds the tasks a plan is missing, from the readiness checklist. Returns what changed. */
  async function draftInto(planID, projectID) {
    const rows = await SELECT.from(ReadinessItems)
      .columns('itemKey', 'category', 'kind', 'title', 'severity', 'present', 'status', 'data')
      .where({ project_ID: projectID })
    const items = rows
      .filter((r) => r.present !== false && r.status !== 'na')
      .map((r) => {
        const d = parse(r.data, {})
        return {
          category: r.category,
          kind: r.kind,
          title: r.title,
          itemKey: r.itemKey,
          severity: r.severity,
          attrs: d.attrs ?? {},
          verify: d.verify ?? [],
        }
      })
    const existing = await tasksOf(planID)
    const result = reconcileDraft(existing, draftTasks(items))
    let seq = existing.reduce((m, t) => Math.max(m, t.seq ?? 0), 0)
    if (result.insert.length)
      await INSERT.into(CutoverTasks).entries(
        result.insert.map((d) => ({
          ID: uuid(),
          plan_ID: planID,
          seq: ++seq,
          phase: d.phase,
          title: d.title,
          detail: d.detail,
          rollback: d.rollback,
          plannedMinutes: d.minutes,
          status: 'planned',
          origin: 'generated',
          sourceKey: d.sourceKey,
          edited: false,
          stale: false,
        })),
      )
    for (const u of result.update) await UPDATE(CutoverTasks).set(u.set).where({ ID: u.ID })
    if (result.stale.length)
      await UPDATE(CutoverTasks)
        .set({ stale: true })
        .where({ ID: { in: result.stale } })
    return {
      added: result.insert.length,
      updated: result.update.length,
      stale: result.stale.length,
      readinessItems: items.length,
    }
  }

  srv.on('cutoverMeta', () => JSON.stringify(meta()))

  srv.on('cutoverOverview', async (req) => {
    const { projectID } = req.data
    await project(req, projectID, ['ID'])
    const plans = await SELECT.from(CutoverPlans)
      .where({ project_ID: projectID })
      .orderBy('createdAt desc')
    const tasks = plans.length
      ? await SELECT.from(CutoverTasks).where({ plan_ID: { in: plans.map((p) => p.ID) } })
      : []
    return JSON.stringify({
      plans: plans.map((plan) => ({
        plan: slim(plan),
        ...stats(
          plan,
          tasks.filter((t) => t.plan_ID === plan.ID),
        ),
      })),
      gate: await gate(projectID),
    })
  })

  srv.on('cutoverPlan', async (req) => {
    const plan = await planOf(req, req.data.planID)
    const tasks = await tasksOf(plan.ID)
    const sched = scheduleOf(tasks)
    return JSON.stringify({
      plan: slim(plan),
      retrospective: parse(plan.retrospective, null),
      ...stats(plan, tasks),
      schedule: sched.items,
      gate: await gate(plan.project_ID),
    })
  })

  srv.on(
    'createCutoverPlan',
    guarded(async (req) => {
      const { projectID, type, landscape, plannedStart, copyFrom, useActuals, fromReadiness } =
        req.data
      await project(req, projectID, ['ID'])
      const name = String(req.data.name ?? '').trim()
      if (!name) return req.reject(400, 'Give the plan a name')
      const planType = type || 'rehearsal'
      if (!PLAN_TYPE_IDS.has(planType)) return req.reject(400, `Unknown plan type "${planType}"`)
      let source = null
      if (copyFrom) {
        source = await planOf(req, copyFrom)
        if (source.project_ID !== projectID)
          return req.reject(400, 'The plan to copy belongs to another project')
      }
      const ID = uuid()
      await INSERT.into(CutoverPlans).entries({
        ID,
        project_ID: projectID,
        name: name.slice(0, 200),
        type: planType,
        landscape: landscape ? String(landscape).slice(0, 120) : null,
        plannedStart: plannedStart ?? null,
        status: 'draft',
        copiedFrom: source?.ID ?? null,
      })
      if (source) {
        const from = await tasksOf(source.ID)
        const ids = new Map(from.map((t) => [t.ID, uuid()]))
        const entries = from.map((t) => {
          const deps = parseDeps(t.dependsOn)
          const actual =
            t.startedAt && t.finishedAt && t.status === 'done'
              ? Math.max(1, Math.round((new Date(t.finishedAt) - new Date(t.startedAt)) / 60_000))
              : null
          return {
            ID: ids.get(t.ID),
            plan_ID: ID,
            seq: t.seq,
            phase: t.phase,
            title: t.title,
            detail: t.detail,
            rollback: t.rollback,
            owner: t.owner,
            plannedMinutes: useActuals && actual ? actual : t.plannedMinutes,
            dependsOn:
              deps === null ? null : JSON.stringify(deps.map((d) => ids.get(d)).filter(Boolean)),
            status: 'planned',
            origin: t.origin,
            sourceKey: t.sourceKey,
            edited: t.edited,
            stale: t.stale,
          }
        })
        if (entries.length) await INSERT.into(CutoverTasks).entries(entries)
        await addLog(ID, `Plan copied from "${source.name}" (${entries.length} tasks)`)
      } else {
        await addLog(ID, 'Plan created')
        if (fromReadiness) {
          const r = await draftInto(ID, projectID)
          await addLog(ID, `Tasks drafted from the readiness checklist (${r.added} tasks)`)
        }
      }
      return SELECT.one.from(CutoverPlans).where({ ID })
    }),
  )

  srv.on(
    'updateCutoverPlan',
    guarded(async (req) => {
      const { planID, name, type, landscape, plannedStart, note, clearStart } = req.data
      const plan = await planOf(req, planID)
      const set = {}
      if (name != null) {
        if (!String(name).trim()) return req.reject(400, 'Give the plan a name')
        set.name = String(name).trim().slice(0, 200)
      }
      if (type != null) {
        if (!PLAN_TYPE_IDS.has(type)) return req.reject(400, `Unknown plan type "${type}"`)
        set.type = type
      }
      if (landscape != null) set.landscape = String(landscape).slice(0, 120)
      if (note != null) set.note = String(note).slice(0, 2000)
      if (plannedStart != null) set.plannedStart = plannedStart
      else if (clearStart) set.plannedStart = null
      if (Object.keys(set).length) await UPDATE(CutoverPlans).set(set).where({ ID: planID })
      return { ...plan, ...set }
    }),
  )

  srv.on(
    'setCutoverPlanStatus',
    guarded(async (req) => {
      const { planID, status } = req.data
      const plan = await planOf(req, planID)
      if (!PLAN_STATUS_IDS.has(status)) return req.reject(400, `Unknown plan status "${status}"`)
      if (status === plan.status) return plan
      const t = now()
      const set = { status }
      if (status === 'draft') Object.assign(set, { startedAt: null, finishedAt: null })
      else if (status === 'running')
        Object.assign(set, { startedAt: plan.startedAt ?? t, finishedAt: null })
      else if (status === 'done')
        Object.assign(set, { startedAt: plan.startedAt ?? t, finishedAt: t })
      else if (status === 'cancelled') set.finishedAt = t
      await UPDATE(CutoverPlans).set(set).where({ ID: planID })
      await addLog(
        planID,
        `Plan: ${label(PLAN_STATUSES, plan.status)} → ${label(PLAN_STATUSES, status)}`,
      )
      return { ...plan, ...set }
    }),
  )

  srv.on(
    'decideCutover',
    guarded(async (req) => {
      const { planID, decision, note } = req.data
      const plan = await planOf(req, planID)
      const clear = decision == null || decision === ''
      if (!clear && !DECISION_IDS.has(decision))
        return req.reject(400, `Unknown decision "${decision}"`)
      const set = clear
        ? { decision: null, decisionNote: null, decidedAt: null, decidedBy: null }
        : {
            decision,
            decisionNote: note != null ? String(note).slice(0, 2000) : plan.decisionNote,
            decidedAt: now(),
            decidedBy: userOf(req),
          }
      await UPDATE(CutoverPlans).set(set).where({ ID: planID })
      await addLog(planID, clear ? 'Decision withdrawn' : `Decision: ${label(DECISIONS, decision)}`)
      return { ...plan, ...set }
    }),
  )

  srv.on(
    'deleteCutoverPlan',
    guarded(async (req) => {
      const plan = await planOf(req, req.data.planID)
      await DELETE.from(CutoverLog).where({ plan_ID: plan.ID })
      await DELETE.from(CutoverTasks).where({ plan_ID: plan.ID })
      await DELETE.from(CutoverPlans).where({ ID: plan.ID })
      return true
    }),
  )

  srv.on(
    'draftCutoverTasks',
    guarded(async (req) => {
      const plan = await planOf(req, req.data.planID)
      const result = await draftInto(plan.ID, plan.project_ID)
      await addLog(
        plan.ID,
        `Drafted from the readiness checklist: ${result.added} new, ${result.updated} updated, ${result.stale} no longer needed`,
      )
      return JSON.stringify(result)
    }),
  )

  srv.on(
    'addCutoverTask',
    guarded(async (req) => {
      const { planID, phase } = req.data
      const plan = await planOf(req, planID)
      const title = String(req.data.title ?? '').trim()
      if (!title) return req.reject(400, 'Give the task a title')
      if (!PHASE_IDS.has(phase)) return req.reject(400, `Unknown phase "${phase}"`)
      const existing = await tasksOf(plan.ID)
      const ID = uuid()
      await INSERT.into(CutoverTasks).entries({
        ID,
        plan_ID: plan.ID,
        seq: existing.reduce((m, t) => Math.max(m, t.seq ?? 0), 0) + 1,
        phase,
        title: title.slice(0, 300),
        plannedMinutes: 10,
        status: 'planned',
        origin: 'manual',
        edited: false,
        stale: false,
      })
      return SELECT.one.from(CutoverTasks).where({ ID })
    }),
  )

  srv.on(
    'updateCutoverTask',
    guarded(async (req) => {
      const {
        taskID,
        phase,
        title,
        detail,
        rollback,
        owner,
        plannedMinutes,
        dependsOn,
        status,
        note,
      } = req.data
      const row = await taskOf(req, taskID)
      const set = {}
      let text = null
      if (phase != null) {
        if (!PHASE_IDS.has(phase)) return req.reject(400, `Unknown phase "${phase}"`)
        if (phase !== row.phase) set.phase = phase
      }
      if (title != null) {
        if (!String(title).trim()) return req.reject(400, 'Give the task a title')
        set.title = String(title).trim().slice(0, 300)
      }
      if (detail != null) set.detail = String(detail).slice(0, 4000)
      if (rollback != null) set.rollback = String(rollback).slice(0, 2000)
      if (owner != null) set.owner = String(owner).slice(0, 120)
      if (note != null) set.note = String(note).slice(0, 2000)
      if (plannedMinutes != null) {
        if (!Number.isInteger(plannedMinutes) || plannedMinutes < 0 || plannedMinutes > MAX_MINUTES)
          return req.reject(400, 'The planned time is a number of minutes')
        set.plannedMinutes = plannedMinutes
      }
      const siblings = await tasksOf(row.plan_ID)
      if (dependsOn != null) {
        if (dependsOn === 'default') set.dependsOn = null
        else {
          const ids = parseDeps(dependsOn)
          if (ids === null)
            return req.reject(400, 'The tasks to wait for must be a list of task ids')
          const known = new Set(siblings.map((t) => t.ID))
          if (ids.some((id) => id === row.ID || !known.has(id)))
            return req.reject(400, 'A task can only wait for other tasks of the same plan')
          set.dependsOn = JSON.stringify([...new Set(ids)])
        }
      }
      if (status != null) {
        if (!STATUS_IDS.has(status)) return req.reject(400, `Unknown status "${status}"`)
        if (status !== row.status) {
          const t = now()
          Object.assign(
            set,
            { status },
            status === 'planned'
              ? { startedAt: null, finishedAt: null }
              : status === 'running'
                ? { startedAt: row.startedAt ?? t, finishedAt: null }
                : status === 'blocked'
                  ? { finishedAt: null }
                  : status === 'done'
                    ? { startedAt: row.startedAt ?? t, finishedAt: t }
                    : { finishedAt: t },
          )
          text = `${row.title}: ${label(STATUSES, row.status)} → ${label(STATUSES, status)}`
        }
      }
      // what the text of a drafted task says is the person's now: a new draft leaves it alone
      if (
        row.origin === 'generated' &&
        ['title', 'detail', 'rollback', 'phase'].some((k) => k in set && set[k] !== (row[k] ?? ''))
      )
        set.edited = true
      if (!Object.keys(set).length) return row
      if ('dependsOn' in set || 'phase' in set) {
        try {
          assertSchedulable(siblings.map((t) => (t.ID === row.ID ? { ...t, ...set } : t)))
        } catch (e) {
          if (e instanceof ScheduleError) return req.reject(409, e.message)
          throw e
        }
      }
      await UPDATE(CutoverTasks).set(set).where({ ID: row.ID })
      if (text) await addLog(row.plan_ID, text, row)
      return { ...row, ...set }
    }),
  )

  srv.on(
    'moveCutoverTask',
    guarded(async (req) => {
      const { taskID, delta } = req.data
      const row = await taskOf(req, taskID)
      const all = await tasksOf(row.plan_ID)
      const group = sortTasks(all.filter((t) => t.phase === row.phase))
      const from = group.findIndex((t) => t.ID === row.ID)
      const to = Math.min(group.length - 1, Math.max(0, from + (delta < 0 ? -1 : 1)))
      if (to === from) return false
      group.splice(to, 0, group.splice(from, 1)[0])
      const renumbered = group.map((t, i) => ({ ...t, seq: (i + 1) * 10 }))
      try {
        assertSchedulable(all.map((t) => renumbered.find((r) => r.ID === t.ID) ?? t))
      } catch (e) {
        if (e instanceof ScheduleError) return req.reject(409, e.message)
        throw e
      }
      for (const t of renumbered)
        if (t.seq !== group.find((g) => g.ID === t.ID).seq)
          await UPDATE(CutoverTasks).set({ seq: t.seq }).where({ ID: t.ID })
      return true
    }),
  )

  srv.on(
    'deleteCutoverTask',
    guarded(async (req) => {
      const row = await taskOf(req, req.data.taskID)
      // tasks that waited for it no longer do
      for (const t of await tasksOf(row.plan_ID)) {
        const deps = parseDeps(t.dependsOn)
        if (deps && deps.includes(row.ID))
          await UPDATE(CutoverTasks)
            .set({ dependsOn: JSON.stringify(deps.filter((d) => d !== row.ID)) })
            .where({ ID: t.ID })
      }
      await addLog(row.plan_ID, `Task removed: ${row.title}`, row)
      await DELETE.from(CutoverTasks).where({ ID: row.ID })
      return true
    }),
  )

  /** The provider a person chose for an AI step: null when none was asked for; a clear error when it cannot be used. */
  const chosenProvider = (req) => {
    const id = req.data.provider
    if (!id || id === 'rules') return null
    const provider = getProvider(id)
    if (!provider?.complete) return req.reject(400, `Unknown AI provider "${id}"`)
    if (!provider.isConfigured())
      return req.reject(400, `Provider "${id}" is not configured on the server`)
    return provider
  }

  // The retrospective of a run: what the numbers say (always), and an AI's reading of them (when a provider is chosen).
  // It is kept on the plan; running it again replaces it.
  srv.on(
    'runCutoverRetrospective',
    guarded(async (req) => {
      const plan = await planOf(req, req.data.planID)
      const provider = chosenProvider(req)
      const tasks = await tasksOf(plan.ID)
      const log = await SELECT.from(CutoverLog).where({ plan_ID: plan.ID }).orderBy('createdAt')
      const sched = scheduleOf(tasks)
      const facts = retroFacts({
        plan,
        tasks,
        log,
        schedule: sched.items,
        plannedMinutes: sched.totalMinutes,
      })
      const result = {
        at: now(),
        generator: 'rules',
        model: null,
        facts,
        rules: retroRules(facts),
        ai: null,
        aiError: '',
      }
      if (provider) {
        const model = req.data.model || provider.defaultModel()
        try {
          const out = await writeRetrospective({
            complete: (r) => provider.complete(r),
            facts,
            model,
            signal: AbortSignal.timeout(90_000),
          })
          Object.assign(result, { ai: out.review, generator: provider.id, model })
        } catch (e) {
          // the numbers are still worth keeping
          LOG.error('runCutoverRetrospective failed:', scrub(e?.stack ?? e))
          result.aiError = scrub(e.message)
        }
      }
      await UPDATE(CutoverPlans)
        .set({ retrospective: JSON.stringify(result), retroAt: result.at })
        .where({ ID: plan.ID })
      await addLog(
        plan.ID,
        `Retrospective made (${result.ai ? 'with ' + result.generator : 'from the numbers'})`,
      )
      return JSON.stringify(result)
    }),
  )

  // Reads a spreadsheet and says what it would make. Writes nothing.
  srv.on(
    'previewCutoverImport',
    guarded(async (req) => {
      const { projectID, format, content, sheet } = req.data
      await project(req, projectID, ['ID'])
      const provider = chosenProvider(req)
      let mapping
      if (req.data.mapping) {
        mapping = parse(req.data.mapping, null)
        if (!mapping || typeof mapping.columns !== 'object')
          return req.reject(400, 'The columns are not valid JSON')
      }
      const read = (m) => {
        try {
          return parseRunbook({ format, content, sheet, mapping: m })
        } catch (e) {
          return req.reject(400, e.message)
        }
      }
      let parsed = read(mapping)
      let usedAi = false
      let aiError = ''
      if (provider) {
        const model = req.data.model || provider.defaultModel()
        const complete = (r) => provider.complete(r)
        const signal = AbortSignal.timeout(90_000)
        try {
          // the headers were not recognised and the person did not choose: the AI says which column is which
          if (!mapping && parsed.map.columns.task === undefined) {
            const m = await mapColumnsWithAi({ complete, rows: parsed.rows, model, signal })
            parsed = read({ headerRow: m.headerRow, columns: m.columns })
            usedAi = true
          }
          // tasks the sheet gave no phase: the AI sorts them
          const open = parsed.tasks.map((t, i) => [t, i]).filter(([t]) => !t.phase)
          if (open.length) {
            const found = await classifyPhases({
              complete,
              tasks: open.map(([t]) => t),
              model,
              signal,
            })
            const byIndex = {}
            for (const [k, phase] of Object.entries(found)) byIndex[open[Number(k)][1]] = phase
            applyPhases(parsed.tasks, byIndex, null)
            usedAi = true
          }
        } catch (e) {
          LOG.error('previewCutoverImport (AI) failed:', scrub(e?.stack ?? e))
          aiError = scrub(e.message)
        }
      }
      const fallback = applyPhases(parsed.tasks)
      const warnings = [...parsed.warnings]
      if (fallback.fallbackUsed)
        warnings.push(
          `${fallback.fallbackUsed} task(s) have no phase and are put in Deployment. Change them after the import${provider ? '' : ', or ask an AI to sort them'}.`,
        )
      const byPhase = {}
      for (const t of parsed.tasks) byPhase[t.phase] = (byPhase[t.phase] ?? 0) + 1
      return JSON.stringify({
        sheets: parsed.sheets,
        sheet: parsed.sheet,
        headers: parsed.map.headers,
        headerRow: parsed.map.headerRow,
        columns: parsed.map.columns,
        detected: parsed.map.detected,
        tasks: parsed.tasks,
        warnings,
        suggestedStart: parsed.suggestedStart,
        usedAi,
        aiError,
        totals: {
          tasks: parsed.tasks.length,
          minutes: parsed.tasks.reduce((m, t) => m + (t.minutes ?? 10), 0),
          byPhase,
        },
      })
    }),
  )

  // Makes a plan from the tasks of a preview. The tasks are checked again: this action trusts nothing the page sends.
  srv.on(
    'importCutoverRunbook',
    guarded(async (req) => {
      const { projectID, type, landscape, plannedStart } = req.data
      await project(req, projectID, ['ID'])
      const name = String(req.data.name ?? '').trim()
      if (!name) return req.reject(400, 'Give the plan a name')
      const planType = type || 'rehearsal'
      if (!PLAN_TYPE_IDS.has(planType)) return req.reject(400, `Unknown plan type "${planType}"`)
      const list = parse(req.data.tasks, null)
      if (!Array.isArray(list) || !list.length)
        return req.reject(400, 'There are no tasks to import')
      if (list.length > MAX_TASKS) return req.reject(400, `Import at most ${MAX_TASKS} tasks`)
      const ids = list.map(() => uuid())
      const entries = []
      for (const [i, t] of list.entries()) {
        const title = String(t?.title ?? '').trim()
        if (!title) return req.reject(400, `Task ${i + 1} has no text`)
        if (!PHASE_IDS.has(t.phase)) return req.reject(400, `Task "${title}" has an unknown phase`)
        const minutes =
          Number.isInteger(t.minutes) && t.minutes >= 0 && t.minutes <= MAX_MINUTES ? t.minutes : 10
        const deps = Array.isArray(t.dependsOn)
          ? [
              ...new Set(
                t.dependsOn.filter(
                  (d) => Number.isInteger(d) && d >= 0 && d < list.length && d !== i,
                ),
              ),
            ]
          : null
        entries.push({
          ID: ids[i],
          seq: i + 1,
          phase: t.phase,
          title: title.slice(0, 300),
          detail: String(t.detail ?? '').slice(0, 4000),
          rollback: String(t.rollback ?? '').slice(0, 2000),
          owner: String(t.owner ?? '').slice(0, 120),
          note: String(t.note ?? '').slice(0, 2000),
          plannedMinutes: minutes,
          dependsOn: deps === null ? null : JSON.stringify(deps.map((d) => ids[d])),
          status: 'planned',
          origin: 'imported',
          edited: false,
          stale: false,
        })
      }
      // a circle in the predecessors of the sheet is refused like one made by hand
      try {
        assertSchedulable(entries)
      } catch (e) {
        if (e instanceof ScheduleError) return req.reject(409, e.message)
        throw e
      }
      const ID = uuid()
      await INSERT.into(CutoverPlans).entries({
        ID,
        project_ID: projectID,
        name: name.slice(0, 200),
        type: planType,
        landscape: landscape ? String(landscape).slice(0, 120) : null,
        plannedStart: plannedStart ?? null,
        status: 'draft',
      })
      await INSERT.into(CutoverTasks).entries(entries.map((e) => ({ ...e, plan_ID: ID })))
      await addLog(ID, `Plan imported from a spreadsheet (${entries.length} tasks)`)
      return SELECT.one.from(CutoverPlans).where({ ID })
    }),
  )
}
