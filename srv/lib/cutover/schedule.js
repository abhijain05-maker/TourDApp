// When each task runs. Pure functions, no database.
//
// A task starts when the tasks it waits for are finished. `dependsOn` is null ("after the previous task", the default of
// a runbook that is read from top to bottom) or a list of task ids (an empty list starts at the beginning of the plan, so
// the task runs beside the others). Tasks of an off-plan phase (hypercare, rollback) are not part of the planned time.
import { phaseOrder, isOffPlan } from './catalog.js'

export class ScheduleError extends Error {}

/** The order of a runbook: by phase, then by seq. */
export const sortTasks = (tasks) =>
  [...tasks].sort(
    (a, b) =>
      phaseOrder(a.phase) - phaseOrder(b.phase) ||
      (a.seq ?? 0) - (b.seq ?? 0) ||
      String(a.ID).localeCompare(String(b.ID)),
  )

/** null (after the previous task) or an array of ids. Text that is not a list of ids counts as null. */
export function parseDeps(value) {
  if (value == null || value === '') return null
  if (Array.isArray(value)) return value.map(String)
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : null
  } catch {
    return null
  }
}

/**
 * @param {Array<{ID: string, phase: string, seq?: number, plannedMinutes?: number, dependsOn?: string|string[]|null}>} tasks
 * @returns {{items: Array<{ID: string, startMin: number, endMin: number, critical: boolean}>, totalMinutes: number}}
 * @throws {ScheduleError} when the tasks wait for each other in a circle
 */
export function schedule(tasks) {
  const main = sortTasks(tasks).filter((t) => !isOffPlan(t.phase))
  const byId = new Map(main.map((t) => [t.ID, t]))
  const previous = new Map(main.map((t, i) => [t.ID, i ? main[i - 1].ID : null]))
  const done = new Map()
  const visiting = new Set()

  const depsOf = (t) => {
    const deps = parseDeps(t.dependsOn)
    if (deps === null) return previous.get(t.ID) ? [previous.get(t.ID)] : []
    return deps.filter((id) => id !== t.ID && byId.has(id))
  }

  function visit(t) {
    if (done.has(t.ID)) return done.get(t.ID)
    if (visiting.has(t.ID))
      throw new ScheduleError(
        `The tasks wait for each other in a circle (around "${t.title ?? t.ID}")`,
      )
    visiting.add(t.ID)
    let startMin = 0
    let via = null
    for (const id of depsOf(t)) {
      const d = visit(byId.get(id))
      if (d.endMin > startMin || (via === null && d.endMin >= startMin)) {
        startMin = d.endMin
        via = id
      }
    }
    visiting.delete(t.ID)
    const minutes = Math.max(0, Number(t.plannedMinutes) || 0)
    const row = { ID: t.ID, startMin, endMin: startMin + minutes, critical: false, via }
    done.set(t.ID, row)
    return row
  }

  for (const t of main) visit(t)
  const rows = main.map((t) => done.get(t.ID))
  const totalMinutes = rows.reduce((m, r) => Math.max(m, r.endMin), 0)

  // the critical path: from the task that ends last, back through the task that made each one wait
  let cursor = rows.filter((r) => r.endMin === totalMinutes && r.endMin > 0).pop()
  while (cursor) {
    cursor.critical = true
    cursor = cursor.via ? done.get(cursor.via) : null
  }
  return {
    items: rows.map(({ ID, startMin, endMin, critical }) => ({ ID, startMin, endMin, critical })),
    totalMinutes,
  }
}

/** Throws when a list of tasks has a circle; the server runs it before it saves a change of order or dependencies. */
export const assertSchedulable = (tasks) => {
  schedule(tasks)
}
