// QuickDev Agent: the troubleshooting tools. All of them only read, through the data model and the area services, as
// the user who asks; nothing here runs SQL text, reads log files or opens a shell.
//
//   diagnose_project : fixed checks of one project (files, Git, file sync, reviews, tour generation, AI, go-live,
//                      server errors, errors of the user's page) → what is wrong, why, what to do, which page
//   recent_errors    : the newest failed requests on the server (of a project, or the user's own) and of the page
//   read_data        : rows of QuickDev's own tables (a fixed list), secrets never included
//   server_health    : database, version, AI, failures of the last day
import cds from '@sap/cds'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { maskSecrets } from '../llm/redact.js'
import { recentErrors, errorCounts } from './diagnostics.js'

const DAY = 24 * 60 * 60_000
const STARTED = Date.now()
const clip = (s, n = 300) => {
  const t = maskSecrets(String(s ?? '').replace(/\s+/g, ' ').trim())
  return t.length > n ? t.slice(0, n) + '…' : t
}
const parse = (s, fallback = null) => {
  if (s && typeof s === 'object') return s
  try {
    return s ? JSON.parse(s) : fallback
  } catch {
    return fallback
  }
}
const ago = (iso) => {
  const ms = Date.now() - Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  const m = Math.round(ms / 60_000)
  return m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`
}

// ------------------------------------------------------------------------------------------------ read_data
/** The tables the agent may read: name → [entity, how it belongs to a project]. */
export const TABLES = {
  projects: ['tourd.Projects', 'self'],
  files: ['tourd.Sources', 'project'],
  recordings: ['tourd.Recordings', 'project'],
  tours: ['tourd.Tours', 'project'],
  test_plans: ['tourd.TestPlans', 'project'],
  help_sets: ['tourd.HelpSets', 'project'],
  generation_jobs: ['tourd.GenerationJobs', 'project'],
  readiness_items: ['tourd.ReadinessItems', 'project'],
  readiness_scans: ['tourd.ReadinessScans', 'project'],
  cutover_plans: ['tourd.CutoverPlans', 'project'],
  cutover_tasks: ['tourd.CutoverTasks', ['plan', 'tourd.CutoverPlans']],
  cutover_log: ['tourd.CutoverLog', ['plan', 'tourd.CutoverPlans']],
  repository: ['review.Connections', 'project'],
  guidelines: ['review.Guidelines', 'project'],
  rules: ['review.Rules', 'project'],
  reviews: ['review.Reviews', 'project'],
  findings: ['review.Findings', 'project'],
  requirements: ['qtest.Requirements', 'project'],
  test_cases: ['qtest.TestCases', 'project'],
  coverage: ['qtest.Coverage', 'project'],
  runs: ['qtest.Runs', 'project'],
  run_items: ['qtest.RunItems', ['run', 'qtest.Runs']],
}
// never returned, whatever is asked: secrets and their traces
const SECRET = /token|secret|password|passwd|hash|apikey|api_key|credential|Enc$/i
// long texts that help to troubleshoot are kept (clipped); other long texts (file contents, diffs, snapshots) are not read
const LONG_KEPT = new Set(['error', 'counts', 'report', 'skipped', 'summary', 'explanation', 'acceptance', 'description', 'actual'])
const MAX_ROWS = 100

/** The columns of a table the agent may see. */
export function columnsOf(entity) {
  const out = []
  for (const [name, el] of Object.entries(entity.elements ?? {})) {
    if (SECRET.test(name)) continue
    // associations are left out: their foreign keys (project_ID, ...) are columns of their own
    if (el.isAssociation || el.type === 'cds.Association' || el.type === 'cds.Composition') continue
    if (el.type === 'cds.LargeString' && !LONG_KEPT.has(name)) continue
    out.push(name)
  }
  return out
}

async function readData({ table, projectID, where, limit, columns }) {
  const def = TABLES[table]
  if (!def) throw new Error(`There is no table "${table}". The tables are: ${Object.keys(TABLES).join(', ')}.`)
  const entity = cds.model.definitions[def[0]]
  const allowed = columnsOf(entity)
  const wanted = Array.isArray(columns) && columns.length ? columns.filter((c) => allowed.includes(c)) : allowed
  const q = SELECT.from(entity).columns(wanted.length ? wanted : allowed)
  const filter = {}
  if (projectID) {
    if (def[1] === 'self') filter.ID = projectID
    else if (def[1] === 'project') filter.project_ID = projectID
    else {
      const [link, parent] = def[1]
      const ids = (await SELECT.from(parent).columns('ID').where({ project_ID: projectID }).limit(500)).map((r) => r.ID)
      if (!ids.length) return { table, count: 0, rows: [] }
      filter[`${link}_ID`] = { in: ids }
    }
  }
  for (const [k, v] of Object.entries(where && typeof where === 'object' ? where : {})) {
    if (!allowed.includes(k)) throw new Error(`"${k}" is not a column of ${table} that can be filtered. Columns: ${allowed.join(', ')}.`)
    if (v !== null && typeof v === 'object') throw new Error(`Filter "${k}" with a plain value (text, number, true/false).`)
    filter[k] = v
  }
  if (Object.keys(filter).length) q.where(filter)
  if (allowed.includes('modifiedAt')) q.orderBy('modifiedAt desc')
  else if (allowed.includes('createdAt')) q.orderBy('createdAt desc')
  const n = Math.min(Math.max(Number(limit) || 20, 1), MAX_ROWS)
  q.limit(n)
  const count = SELECT.one.from(entity).columns('count(*) as n')
  if (Object.keys(filter).length) count.where(filter)
  const [rows, total] = await Promise.all([q, count])
  const clean = rows.map((r) => {
    const o = {}
    for (const [k, v] of Object.entries(r)) if (v !== null && v !== undefined && v !== '') o[k] = typeof v === 'string' ? clip(v, LONG_KEPT.has(k) ? 600 : 200) : v
    return o
  })
  return { table, count: total?.n ?? clean.length, shown: clean.length, rows: clean }
}

// ------------------------------------------------------------------------------------------------ diagnose_project
const check = (area, state, title, detail = '', fix = '', page = null) => ({ area, state, title, detail: clip(detail, 400), fix, page })

async function diagnose({ p, T, R, askJson, ask, pageErrors, live }) {
  const checks = []
  const [row, fileCount, conn, info, home, ai, jobs, reviews] = await Promise.all([
    SELECT.one.from(T.Projects).columns('ID', 'name', 'parseStatus', 'skipped', 'inventory', 'modifiedAt').where({ ID: p.ID }),
    SELECT.one.from(T.Sources).columns('count(*) as n').where({ project_ID: p.ID, deleted: false }),
    SELECT.one.from(R.Connections).columns('ID', 'status', 'statusText', 'checkedAt', 'syncStatus', 'syncText', 'syncedAt', 'syncFiles', 'branch', 'folder', 'url').where({ project_ID: p.ID }),
    askJson('ReviewService', 'projectInfo', { projectID: p.ID }),
    askJson('QuickDevService', 'home', {}),
    askJson('QuickDevService', 'ai', {}),
    SELECT.from(T.GenerationJobs).columns('status', 'stage', 'error', 'provider', 'modifiedAt').where({ project_ID: p.ID, status: 'failed' }).orderBy('modifiedAt desc').limit(3),
    SELECT.from(R.Reviews).columns('code', 'title', 'status', 'error', 'phase', 'startedAt', 'createdAt', 'gate').where({ project_ID: p.ID }).orderBy('createdAt desc').limit(5),
  ])

  // files
  const files = fileCount?.n ?? 0
  if (!files)
    checks.push(conn ? check('files', 'error', 'The project has no files', 'A repository is connected, but no files came from it.', 'Pull the files from Git (Files or Settings) and look at the state it shows.', 'files') : check('files', 'error', 'The project has no files', 'Tours, help, tests, readiness and the review of files need the app\'s files.', 'Connect the Git repository in Settings (or upload a folder for a demo).', 'settings'))
  else {
    const inv = parse(row?.inventory, {})
    const warnings = Array.isArray(inv?.warnings) ? inv.warnings : []
    const skipped = parse(row?.skipped, [])
    const views = Array.isArray(inv?.views) ? inv.views.length : 0
    if (!views) checks.push(check('files', 'warn', `${files} files, but no XML view was found`, 'Tours, help and tests point at controls of XML views.', 'Check Folder in the repository (Settings): it must contain the webapp of the UI5 app.', 'settings'))
    else checks.push(check('files', warnings.length ? 'warn' : 'ok', `${files} files, ${views} views read`, warnings.length ? `${warnings.length} warning(s), e.g. ${warnings.slice(0, 3).map((w) => w.message ?? w).join('; ')}` : '', warnings.length ? 'Open Files and look at the warnings; a file that cannot be read is left out.' : '', warnings.length ? 'files' : null))
    if (Array.isArray(skipped) && skipped.length) checks.push(check('files', 'info', `${skipped.length} file(s) were left out`, skipped.slice(0, 5).map((s) => s.path ?? s).join(', '), 'Files over 2 MB, binaries, node_modules, build output and secrets are left out on purpose.', 'files'))
  }

  // repository and file sync
  if (!conn) checks.push(check('git', 'warn', 'No Git repository connected', 'Reviews, pulling the files and the branch list need one.', 'Connect it in Settings: public needs no token, private needs an access token (one that may write, to push from QuickDev).', 'settings'))
  else {
    let c = conn
    if (live) {
      try {
        const tested = parse(await ask('ReviewService', 'testConnection', { projectID: p.ID }), null)
        if (tested) c = { ...conn, status: tested.status ?? conn.status, statusText: tested.statusText ?? conn.statusText, checkedAt: new Date().toISOString() }
      } catch (e) {
        checks.push(check('git', 'info', 'The connection could not be tested now', e.message, 'Use "Test connection" in Settings (it needs the Editor role).', 'settings'))
      }
    }
    if (c.status === 'failed') checks.push(check('git', 'error', 'The repository cannot be reached', c.statusText, 'Check the address, Public / Private and the token in Settings (see "The repository is not found or needs a token" in the guide).', 'settings'))
    else checks.push(check('git', 'ok', 'The repository answers', c.statusText || c.url))
    if (c.syncStatus === 'failed') checks.push(check('sync', 'error', 'Pulling the files failed', c.syncText, 'Correct the cause (folder, branch, size, token) and pull again.', 'files'))
    else if (c.syncStatus === 'running') checks.push(check('sync', 'info', 'The files are being pulled', 'It runs in the background.', 'If it does not finish, pull again: a restart of the server ends a running pull.', 'files'))
    else if (c.syncStatus === 'ok') checks.push(check('sync', 'ok', `Files pulled ${ago(c.syncedAt)}`, `${c.syncFiles ?? ''} files${c.branch ? `, branch ${c.branch}` : ''}${c.folder ? `, folder ${c.folder}` : ''}`))
  }

  // reviews
  if (info && !info.rules) checks.push(check('review', 'warn', 'The project has no rules', 'A review checks the changed code against the project\'s rules; without rules it finds little.', 'Add a rule pack, upload the client\'s guideline or copy the rules of another project (Settings › Guidelines).', 'settings.guidelines'))
  for (const r of reviews.filter((x) => x.status === 'failed').slice(0, 2)) checks.push(check('review', 'error', `Review ${r.code} failed`, `${r.title ?? ''}: ${r.error ?? 'no reason stored'}`, 'Read the reason; then run it again from the review. With an AI error, try again later or review with patterns only.', 'review'))
  for (const r of reviews.filter((x) => x.status === 'running')) {
    const long = Date.now() - Date.parse(r.startedAt ?? r.createdAt) > 30 * 60_000
    if (long) checks.push(check('review', 'warn', `Review ${r.code} runs for a long time`, `Started ${ago(r.startedAt ?? r.createdAt)}, at: ${r.phase ?? '—'}.`, 'A restart of the server ends a running review: start it again.', 'review'))
  }

  // tour generation
  for (const j of jobs.filter((x) => Date.now() - Date.parse(x.modifiedAt) < 7 * DAY).slice(0, 2)) checks.push(check('design', 'warn', `Generating a tour failed ${ago(j.modifiedAt)}`, `${j.provider ?? ''} at ${j.stage ?? '—'}: ${j.error ?? ''}`, 'Generate it again; with an AI error, try later or use the rule-based draft.', 'design.tours'))

  // AI
  if (ai) {
    if (!ai.ai) checks.push(check('ai', ai.problem ? 'warn' : 'info', 'No AI is on', ai.problem || 'Everything works with rules; AI drafts and explanations are off.', ai.problem ? 'The administrator sets TOURD_LLM_PROVIDER and its key in .env, then restarts the server.' : ''))
    else checks.push(check('ai', 'ok', `AI on: ${ai.label}`))
  }

  // the state of the areas (failing tests, readiness)
  const summary = (home?.projects ?? []).find((x) => x.ID === p.ID)
  if (summary?.testing?.failing) checks.push(check('testing', 'warn', `${summary.testing.failing} test case(s) fail`, '', 'Open the failing cases in Testing; their newest result says what happened.', 'testing.cases'))
  if (summary?.golive?.readiness?.broken) checks.push(check('golive', 'warn', `${summary.golive.readiness.broken} readiness check(s) do not work`, '', 'Open the checklist; "Explain this check" says what usually goes wrong.', 'golive.checklist'))
  if (summary?.review?.last?.gate === 'fail') checks.push(check('review', 'warn', 'The latest review failed its gate', '', 'Open its findings: blockers and majors decide the gate.', 'review'))

  // errors the server and the page saw
  const server = recentErrors({ projectID: p.ID, limit: 5 })
  if (server.length) checks.push(check('server', server.some((e) => e.status >= 500) ? 'error' : 'warn', `${server.length} failed request(s) on the server in the last day`, server.map((e) => `${e.at.slice(11, 16)} ${e.service}.${e.event}: ${e.status} ${e.message}`).join(' | ')))
  if (pageErrors.length) checks.push(check('page', 'warn', `${pageErrors.length} error(s) in the browser on the open page`, pageErrors.slice(-5).map((e) => `${e.kind}${e.status ? ' ' + e.status : ''}${e.url ? ' ' + e.url : ''}: ${e.message}`).join(' | '), 'A failed load of UI5 or a 401/403 often means the network, the login or a blocked address; reload the page first.'))

  const order = { error: 0, warn: 1, info: 2, ok: 3 }
  checks.sort((a, b) => order[a.state] - order[b.state])
  return { project: { ID: p.ID, name: p.name }, errors: checks.filter((c) => c.state === 'error').length, warnings: checks.filter((c) => c.state === 'warn').length, checks }
}

// ------------------------------------------------------------------------------------------------ server_health
let VERSION = null
const versionOf = () => {
  try {
    VERSION ??= JSON.parse(readFileSync(join(cds.root, 'package.json'), 'utf8')).version ?? ''
  } catch {
    VERSION = ''
  }
  return VERSION
}

async function health({ T, R, askJson }) {
  const t0 = Date.now()
  let db = { ok: true }
  try {
    const n = await SELECT.one.from(T.Projects).columns('count(*) as n')
    db = { ok: true, ms: Date.now() - t0, projects: n?.n ?? 0 }
  } catch (e) {
    db = { ok: false, error: clip(e.message, 200) }
  }
  const since = new Date(Date.now() - DAY).toISOString()
  const safe = async (q) => {
    try {
      return (await q)?.n ?? 0
    } catch {
      return null
    }
  }
  const [failedTours, failedReviews, failedSyncs, ai] = await Promise.all([
    safe(SELECT.one.from(T.GenerationJobs).columns('count(*) as n').where({ status: 'failed', modifiedAt: { '>=': since } })),
    safe(SELECT.one.from(R.Reviews).columns('count(*) as n').where({ status: 'failed', modifiedAt: { '>=': since } })),
    safe(SELECT.one.from(R.Connections).columns('count(*) as n').where({ syncStatus: 'failed' })),
    askJson('QuickDevService', 'ai', {}),
  ])
  return {
    version: versionOf(),
    node: process.version,
    upSince: new Date(STARTED).toISOString(),
    memoryMB: Math.round(process.memoryUsage().rss / 1048576),
    database: db,
    ai: ai ? { on: !!ai.ai, label: ai.label, problem: ai.problem || '' } : null,
    lastDay: { requestErrors: errorCounts(), failedTourGenerations: failedTours, failedReviews, repositoriesWithFailedSync: failedSyncs },
  }
}

// ------------------------------------------------------------------------------------------------ the tools
export function diagnosticTools({ ask, askJson, project, pageErrors = [], userId = null }) {
  const T = cds.entities('tourd')
  const R = cds.entities('review')
  const P_OPT = { project: { type: 'string', desc: 'project name or ID' } }
  return [
    {
      name: 'diagnose_project',
      kind: 'read',
      description:
        'Troubleshoots a project: checks its files, Git connection (tested live), file sync, rules, failed or stuck reviews, failed tour generation, the AI, failing tests, broken readiness checks, failed server requests of the last day and errors of the user\'s open page. Each check: area, state (error|warn|info|ok), title, detail, fix, page. Use it first when the user reports a problem or an error.',
      params: { project: { type: 'string', required: true, desc: 'project name or ID' }, live: { type: 'boolean', desc: 'test the Git connection now (default true)' } },
      run: async ({ project: ref, live }) => diagnose({ p: await project(ref), T, R, askJson, ask, pageErrors, live: live !== false }),
    },
    {
      name: 'recent_errors',
      kind: 'read',
      description: 'The newest failed requests on the QuickDev server (of a project, or without one the user\'s own; status, service, action, message, time) and the errors of the user\'s open page (JavaScript errors, failed requests). For "what went wrong", "I got an error".',
      params: { ...P_OPT, minutes: { type: 'number', desc: 'how far back, default 1440 (a day)' } },
      run: async ({ project: ref, minutes }) => {
        const p = ref ? await project(ref) : null
        return { server: recentErrors({ projectID: p?.ID ?? null, user: p ? null : userId, minutes: Number(minutes) || 1440 }), page: pageErrors }
      },
    },
    {
      name: 'read_data',
      kind: 'read',
      description: `Reads rows of QuickDev's own data to look into a problem (read only; secrets are never included). table: ${Object.keys(TABLES).join(', ')}. project limits it to one project. where: equal filters as a JSON object, e.g. {"status":"failed"}. columns: optional list. limit: default 20, at most ${MAX_ROWS}. Newest first. Use the specific tools first; this is for details they do not show.`,
      params: { table: { type: 'string', required: true, enum: Object.keys(TABLES) }, ...P_OPT, where: { type: 'object', desc: 'e.g. {"status":"failed"}' }, columns: { type: 'array', desc: 'column names' }, limit: { type: 'number' } },
      run: async ({ table, project: ref, where, columns, limit }) => {
        const p = ref ? await project(ref) : null
        return readData({ table, projectID: p?.ID ?? null, where: parse(where, where), columns: parse(columns, columns), limit })
      },
    },
    {
      name: 'server_health',
      kind: 'read',
      description: 'The state of the QuickDev server: version, up since, database reachable (and how fast), the AI provider, failed requests, reviews, tour generations and file syncs of the last day.',
      params: {},
      run: async () => health({ T, R, askJson }),
    },
  ]
}
