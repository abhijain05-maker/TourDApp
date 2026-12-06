// What the home page and the project dashboard show: the state of every area of a project, put together from what the
// area services already know. Pure functions over rows, so they can be tested without a database.

const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0)

/** rows: [{ project_ID, n }] -> Map(project_ID -> n) */
export function countsBy(rows) {
  const m = new Map()
  for (const r of rows ?? []) m.set(r.project_ID, Number(r.n) || 0)
  return m
}

/** Readiness items -> { total, done, attention, percent } (done = working or not applicable). */
export function readinessOf(items) {
  const total = items.length
  const done = items.filter((i) => i.status === 'working' || i.status === 'na').length
  const broken = items.filter((i) => i.status === 'broken').length
  const open = items.filter((i) => i.status === 'open').length
  return { total, done, broken, open, percent: pct(done, total) }
}

/** The next cutover plan that is not finished: running first, then the earliest planned start, then the newest. */
export function nextPlanOf(plans) {
  const live = plans.filter((p) => p.status !== 'done' && p.status !== 'cancelled')
  const running = live.find((p) => p.status === 'running')
  if (running) return running
  const dated = live.filter((p) => p.plannedStart).sort((a, b) => String(a.plannedStart).localeCompare(String(b.plannedStart)))
  return dated[0] ?? live[0] ?? null
}

/**
 * The stage a project is in, from what exists: the first area that still needs its first step.
 * Returns one of: files | design | testing | review | golive | live
 */
export function stageOf(p) {
  if (!p.design.files) return 'files'
  if (!p.design.tours && !p.design.recordings && !p.design.help) return 'design'
  if (!p.testing.cases) return 'testing'
  if (!p.review.connected || !p.review.reviews) return 'review'
  if (!p.golive.plans && p.golive.readiness.total === 0) return 'golive'
  return 'live'
}

/** Health of a project for the home card: bad (something is failing or blocking), warn, good, new. */
export function healthOf(p) {
  if (p.testing.failing > 0 || (p.review.last && p.review.last.gate === 'fail') || p.golive.readiness.broken > 0) return 'bad'
  if (p.review.running || p.golive.readiness.open > 0 || (p.testing.cases && p.testing.passRate < 100)) return 'warn'
  if (!p.design.files && !p.testing.cases && !p.review.reviews) return 'new'
  return 'good'
}

/** One project row of the home page. */
export function homeProject(p, { design, testing, review, readiness, plans }) {
  const next = nextPlanOf(plans)
  const row = {
    ID: p.ID,
    name: p.name,
    description: p.description ?? '',
    appId: p.appId ?? '',
    createdAt: p.createdAt,
    modifiedAt: p.modifiedAt,
    design,
    testing: {
      requirements: testing?.requirements ?? 0,
      cases: testing?.cases ?? 0,
      runs: testing?.runs ?? 0,
      passRate: testing?.passRate ?? 0,
      failing: testing?.failing ?? 0,
      coveragePct: testing?.coveragePct ?? 0,
      automationPct: testing?.automationPct ?? 0,
    },
    review: {
      connected: !!review?.connection,
      repo: review?.connection ? review.connection.name : '',
      provider: review?.connection ? review.connection.provider : '',
      reviews: review?.reviews ?? 0,
      rules: review?.rules ?? 0,
      running: review?.last?.status === 'running',
      last: review?.last
        ? { ID: review.last.ID, code: review.last.code, title: review.last.title, status: review.last.status, gate: review.last.gate, counts: review.last.counts, at: review.last.finishedAt || review.last.createdAt }
        : null,
    },
    golive: {
      readiness,
      plans: plans.length,
      next: next ? { ID: next.ID, name: next.name, status: next.status, plannedStart: next.plannedStart ?? null, type: next.type ?? '' } : null,
    },
  }
  row.stage = stageOf(row)
  row.health = healthOf(row)
  return row
}

/** Recent things that happened in a project, newest first. */
export function activityOf({ recordings = [], tours = [], help = [], plans = [], reviews = [], runs = [], cutover = [], scans = [] }, limit = 14) {
  const out = []
  for (const r of recordings) out.push({ area: 'design', type: 'recording', title: r.name || 'Recording', at: r.createdAt, ref: r.ID, by: r.createdBy })
  for (const t of tours) out.push({ area: 'design', type: 'tour', title: t.name, at: t.modifiedAt, ref: t.ID, by: t.modifiedBy })
  for (const h of help) out.push({ area: 'design', type: 'help', title: h.name, at: h.modifiedAt, ref: h.ID, by: h.modifiedBy })
  for (const p of plans) out.push({ area: 'testing', type: 'script', title: p.name, at: p.modifiedAt, ref: p.ID, by: p.modifiedBy })
  for (const r of reviews)
    out.push({ area: 'review', type: 'review', title: `${r.code} ${r.title || ''}`.trim(), at: r.finishedAt || r.createdAt, ref: r.ID, by: r.ranBy, state: r.status === 'done' ? r.gate : r.status })
  for (const r of runs) out.push({ area: 'testing', type: 'run', title: r.name, at: r.createdAt, ref: r.ID, by: r.createdBy, state: r.status })
  for (const c of cutover) out.push({ area: 'golive', type: 'cutover', title: c.name, at: c.modifiedAt, ref: c.ID, by: c.modifiedBy, state: c.status })
  for (const s of scans) out.push({ area: 'golive', type: 'scan', title: `${s.total ?? 0} checks found`, at: s.createdAt, ref: s.ID, by: s.createdBy })
  return out
    .filter((e) => e.at)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, limit)
}
