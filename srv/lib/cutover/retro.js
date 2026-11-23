// The retrospective of a cutover run (usually a rehearsal): what the numbers say, without any AI. The facts are computed
// from the plan, its tasks and its log; `retroRules` turns them into sentences; an AI may read the same facts and say more
// (srv/lib/llm/retro.js). Pure functions, no database.
import { isOffPlan } from './catalog.js'

const minutesBetween = (a, b) =>
  a && b ? Math.max(0, Math.round((new Date(b) - new Date(a)) / 60_000)) : null

const BLOCKED = /→ Blocked$/

/**
 * @param {object} args
 * @param {object} args.plan     { name, type, landscape, status, startedAt, finishedAt, decision, decisionNote, note }
 * @param {object[]} args.tasks  { ID, title, phase, status, owner, plannedMinutes, startedAt, finishedAt, note, origin, createdAt, stale }
 * @param {object[]} [args.log]  { taskID, taskTitle, text }
 * @param {Array<{ID: string, critical: boolean}>} [args.schedule]
 * @param {number} [args.plannedMinutes] the planned time of the plan (the schedule's total)
 */
export function retroFacts({ plan, tasks, log = [], schedule = [], plannedMinutes = 0 }) {
  const critical = new Set(schedule.filter((s) => s.critical).map((s) => s.ID))
  const main = tasks.filter((t) => !isOffPlan(t.phase))
  const row = (t) => ({
    id: t.ID,
    title: t.title,
    phase: t.phase,
    owner: t.owner || '',
    planned: t.plannedMinutes ?? 0,
    critical: critical.has(t.ID),
  })

  const timed = main
    .filter((t) => t.status === 'done')
    .map((t) => ({ ...row(t), actual: minutesBetween(t.startedAt, t.finishedAt) }))
    .filter((t) => t.actual !== null)
  const overruns = timed
    .map((t) => ({ ...t, delta: t.actual - t.planned }))
    .filter((t) => t.delta >= Math.max(5, t.planned * 0.25))
    .sort((a, b) => b.delta - a.delta)
  const underruns = timed
    .map((t) => ({ ...t, delta: t.actual - t.planned }))
    .filter((t) => t.planned - t.actual >= 10 && t.actual <= t.planned * 0.5)
    .sort((a, b) => a.delta - b.delta)

  // a task was blocked when it is now, or when the log says it was at some time
  const blockedIds = new Set(
    log.filter((l) => l.taskID && BLOCKED.test(l.text ?? '')).map((l) => l.taskID),
  )
  for (const t of main) if (t.status === 'blocked') blockedIds.add(t.ID)
  const blocked = main
    .filter((t) => blockedIds.has(t.ID))
    .map((t) => ({
      ...row(t),
      now: t.status,
      times: log.filter((l) => l.taskID === t.ID && BLOCKED.test(l.text ?? '')).length || 1,
      note: t.note || '',
    }))

  const open = main.filter((t) => ['planned', 'running', 'blocked'].includes(t.status))
  const skipped = main.filter((t) => t.status === 'skipped')
  const started = plan.startedAt ? new Date(plan.startedAt).getTime() : null
  const added = tasks
    .filter(
      (t) =>
        t.origin === 'manual' &&
        started !== null &&
        t.createdAt &&
        new Date(t.createdAt).getTime() >= started,
    )
    .map(row)
  const notes = tasks
    .filter((t) => t.note)
    .slice(0, 20)
    .map((t) => ({ title: t.title, status: t.status, note: t.note }))

  const actual = minutesBetween(plan.startedAt, plan.finishedAt)
  const changed = timed
    .filter((t) => Math.abs(t.actual - t.planned) >= 5)
    .map((t) => ({ id: t.id, title: t.title, planned: t.planned, actual: Math.max(1, t.actual) }))

  return {
    plan: {
      name: plan.name,
      type: plan.type,
      landscape: plan.landscape || '',
      status: plan.status,
      decision: plan.decision || '',
      decisionNote: plan.decisionNote || '',
      note: plan.note || '',
    },
    plannedMinutes,
    actualMinutes: actual,
    deltaMinutes: actual === null ? null : actual - plannedMinutes,
    counts: {
      total: main.length,
      done: main.filter((t) => t.status === 'done').length,
      blocked: main.filter((t) => t.status === 'blocked').length,
      skipped: skipped.length,
      open: open.length,
      timed: timed.length,
    },
    overruns: overruns.slice(0, 10),
    underruns: underruns.slice(0, 5),
    blocked: blocked.slice(0, 15),
    open: open.slice(0, 15).map((t) => ({ title: t.title, status: t.status, phase: t.phase })),
    skipped: skipped.slice(0, 10).map((t) => ({ title: t.title })),
    added: added.slice(0, 15),
    notes,
    changed,
  }
}

const dur = (m) => {
  const n = Math.max(0, Math.round(m ?? 0))
  return n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`
}
const sign = (m) => (m >= 0 ? `+${dur(m)}` : `-${dur(-m)}`)

/** What the numbers say, as sentences. The same shape as the answer of the AI (srv/lib/llm/retro.js). */
export function retroRules(facts) {
  const c = facts.counts
  const parts = [
    facts.plannedMinutes ? `Planned ${dur(facts.plannedMinutes)}` : 'No time was planned',
    facts.actualMinutes === null
      ? 'the run is not finished'
      : `took ${dur(facts.actualMinutes)}${facts.plannedMinutes ? ` (${sign(facts.deltaMinutes)})` : ''}`,
  ]
  const summary = `${parts.join(', ')}. ${c.done} of ${c.total} tasks done${c.blocked ? `, ${c.blocked} blocked` : ''}${c.skipped ? `, ${c.skipped} skipped` : ''}.`

  const problems = []
  for (const t of facts.overruns.slice(0, 5))
    problems.push({
      title: t.title,
      what: `Took ${dur(t.actual)}, planned ${dur(t.planned)} (${sign(t.delta)})${t.critical ? ' on the critical path' : ''}.`,
      suggestion: `Plan ${dur(t.actual)} next time${t.owner ? `, and ask ${t.owner} what took long` : ''}.`,
    })
  for (const t of facts.blocked.slice(0, 5))
    problems.push({
      title: t.title,
      what: `Was blocked${t.times > 1 ? ` ${t.times} times` : ''}${t.now === 'blocked' ? ' and still is' : ''}.${t.note ? ` Note: ${t.note}` : ''}`,
      suggestion: 'Find out what stopped it and fix that before the next rehearsal.',
    })
  if (c.open && facts.actualMinutes !== null)
    problems.push({
      title: `${c.open} task(s) were not done`,
      what: facts.open
        .slice(0, 5)
        .map((t) => t.title)
        .join('; '),
      suggestion: 'Decide for each: remove it, skip it with a reason, or plan the time to do it.',
    })

  const wentWell = []
  if (c.total && c.done === c.total) wentWell.push('Every task was done.')
  if (!facts.blocked.length && c.total) wentWell.push('No task was blocked.')
  if (facts.underruns.length)
    wentWell.push(
      `${facts.underruns.length} task(s) were much faster than planned: ${facts.underruns
        .map((t) => t.title)
        .slice(0, 3)
        .join('; ')}.`,
    )
  if (facts.plannedMinutes && facts.deltaMinutes !== null && facts.deltaMinutes <= 0)
    wentWell.push('The run was not longer than planned.')

  const changes = []
  if (facts.changed.length)
    changes.push(
      `Use the times that were really needed for ${facts.changed.length} task(s): copy this plan and tick "Use the times each task really took".`,
    )
  if (facts.added.length)
    changes.push(
      `Tasks added during the run (${facts.added
        .map((t) => t.title)
        .slice(0, 3)
        .join('; ')}) are copied with the plan.`,
    )
  if (facts.skipped.length)
    changes.push(
      `Check the skipped tasks (${facts.skipped
        .map((t) => t.title)
        .slice(0, 3)
        .join('; ')}): remove them if they are not needed.`,
    )
  return { summary, wentWell, problems, changes, risks: [] }
}
