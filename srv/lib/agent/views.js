// QuickDev Agent: what the chat shows besides text. A tool result becomes a block (a table, a status card, documents)
// drawn by the browser (app/quickdev/controller/Agent.js) with buttons that ask the agent the next thing or open a page.
// The model chooses which results to show (`show` in its plan); the blocks themselves are made here from the data, so
// numbers and names in them are always the real ones.
//
//   table : { type, title, columns: [label], rows: [{ cells: [cell], actions: [action] }], more?: action }
//   card  : { type, title, subtitle, icon, tone, chips: [{ text, tone }], kpis: [{ label, value, tone, go }], fields: [[k, v]], actions }
//   docs  : { type, title, items: [{ title, text, source, action }] }
//   cell  : text | { text, tone, mono, go }      action: { label, ask | go, primary? }      tone: ok | bad | warn | info
import { linkOf } from './tools.js'

const list = (v, ...keys) => {
  if (Array.isArray(v)) return v
  for (const k of keys) if (Array.isArray(v?.[k])) return v[k]
  return []
}
const date = (s) => (s ? String(s).slice(0, 10) : '')
const pct = (n) => `${Math.round(Number(n) || 0)}%`
const SEV_TONE = { blocker: 'bad', major: 'warn', minor: 'info', info: 'none' }
const HEALTH_TONE = { good: 'ok', ok: 'ok', warn: 'warn', bad: 'bad' }
const STATE_TONE = { error: 'bad', warn: 'warn', info: 'info', ok: 'ok' }
const STATE_TEXT = { error: 'Problem', warn: 'Warning', info: 'Info', ok: 'OK' }

/** The area cards of a project (a row of QuickDevService.home). */
function projectCard(p) {
  const d = p.design ?? {}
  const t = p.testing ?? {}
  const r = p.review ?? {}
  const g = p.golive ?? {}
  const rd = g.readiness ?? {}
  return {
    type: 'card',
    icon: 'folder-blank',
    title: p.name,
    subtitle: p.appId || '',
    tone: HEALTH_TONE[p.health] ?? 'none',
    chips: [
      { text: `Stage: ${p.stage ?? '—'}`, tone: 'info' },
      { text: `Health: ${p.health ?? '—'}`, tone: HEALTH_TONE[p.health] ?? 'none' },
    ],
    kpis: [
      { label: 'Specifications', value: p.spec?.documents ?? 0, go: `p/${p.ID}/spec`, tone: p.spec?.documents ? 'ok' : 'none' },
      { label: 'Files', value: d.files ?? 0, go: `p/${p.ID}/files`, tone: d.files ? 'ok' : 'warn' },
      { label: 'Tours + help', value: (d.tours ?? 0) + (d.help ?? 0), go: `p/${p.ID}/design?tab=tours` },
      { label: 'Test pass rate', value: t.cases ? pct(t.passRate) : '—', go: `p/${p.ID}/test`, tone: t.failing ? 'bad' : t.cases ? 'ok' : 'none' },
      { label: 'Reviews', value: r.reviews ?? 0, go: `p/${p.ID}/review`, tone: r.last?.gate === 'fail' ? 'bad' : r.reviews ? 'ok' : 'none' },
      { label: 'Readiness', value: rd.total ? pct(rd.percent) : '—', go: `p/${p.ID}/golive`, tone: rd.broken ? 'bad' : rd.total ? 'ok' : 'none' },
    ],
    fields: [
      ['Repository', r.connected ? r.repo || 'connected' : 'not connected'],
      ['Cutover plans', String(g.plans ?? 0)],
    ],
    actions: [{ label: 'Open dashboard', go: `p/${p.ID}`, primary: true }],
  }
}

export function createViews({ project }) {
  const nameOf = async (ref) => {
    try {
      return (await project(ref)).name
    } catch {
      return String(ref ?? '')
    }
  }
  const idOf = async (ref) => {
    try {
      return (await project(ref)).ID
    } catch {
      return null
    }
  }

  /** tool name → (result, args) → block | null */
  const VIEWS = {
    list_projects: (rows) => ({
      type: 'table',
      title: `Projects (${rows.length})`,
      columns: ['Project', 'Stage', 'Health'],
      rows: rows.slice(0, 15).map((p) => ({
        cells: [{ text: p.name, go: `p/${p.ID}` }, p.stage ?? '', { text: p.health ?? '', tone: HEALTH_TONE[p.health] }],
        actions: [{ label: 'Status', ask: `Status of ${p.name}` }],
      })),
    }),

    project_status: (r) => (r?.summary ? projectCard({ ...r.summary, ID: r.project?.ID ?? r.summary.ID }) : null),

    repository_status: async (r, a) => {
      const c = r?.connection
      const pid = await idOf(a.project)
      if (!c)
        return { type: 'card', icon: 'chain-link', title: 'No Git repository', subtitle: 'Connect it: the files, Readiness and Review read it.', tone: 'warn', actions: [{ label: 'Connect repository', go: `p/${pid}/settings`, primary: true }] }
      const s = c.sync
      return {
        type: 'card',
        icon: c.provider === 'azure' ? 'cloud' : 'source-code',
        title: c.name,
        subtitle: c.webUrl || c.url,
        tone: c.status === 'ok' ? 'ok' : 'bad',
        chips: [
          { text: c.access === 'public' ? 'Public' : 'Private · token', tone: 'info' },
          { text: c.status === 'ok' ? 'Connected' : 'Problem', tone: c.status === 'ok' ? 'ok' : 'bad' },
        ],
        fields: [
          ['Branch', c.branch || c.defaultBranch || '—'],
          ['Folder', c.folder || 'whole repository'],
          ['Files', s ? `${s.status === 'ok' ? s.text : s.status === 'running' ? 'pulling…' : s.text}${s.at ? ` (${date(s.at)})` : ''}` : 'not pulled yet'],
          ['Rules', String(r.rules ?? 0)],
          ['Reviews', String(r.reviews ?? 0)],
        ],
        actions: [
          { label: 'Pull files now', ask: `Pull the files of ${await nameOf(a.project)} from Git`, primary: true },
          { label: 'Settings', go: `p/${pid}/settings` },
        ],
      }
    },

    list_pull_requests: async (r, a) => {
      const rows = list(r, 'pulls', 'items')
      const name = await nameOf(a.project)
      if (!rows.length) return { type: 'card', icon: 'inspection', title: 'No open pull request', subtitle: `${name} has no ${a.state || 'open'} pull request.`, actions: [{ label: 'Review a commit instead', ask: `Latest commits of ${name}` }] }
      return {
        type: 'table',
        title: `Pull requests of ${name}`,
        columns: ['#', 'Title', 'Author', 'Branch'],
        rows: rows.slice(0, 12).map((p) => ({
          cells: [{ text: `#${p.number}`, mono: true }, { text: `${p.title ?? ''}${p.draft ? ' (draft)' : ''}` }, p.author ?? '', { text: `${p.source ?? ''} → ${p.target ?? ''}`, mono: true }],
          actions: [{ label: 'Review', ask: `Review pull request #${p.number} of ${name}`, primary: true }],
        })),
      }
    },

    list_branches: async (r, a) => ({
      type: 'table',
      title: `Branches of ${await nameOf(a.project)}`,
      columns: ['Branch', 'Commit'],
      rows: list(r, 'branches').slice(0, 15).map((b) => ({ cells: [{ text: b.name, mono: true }, { text: String(b.sha ?? '').slice(0, 7), mono: true }] })),
    }),

    list_commits: async (r, a) => {
      const name = await nameOf(a.project)
      return {
        type: 'table',
        title: `Latest commits of ${name}`,
        columns: ['Commit', 'Message', 'Author', 'Date'],
        rows: list(r, 'commits').slice(0, 12).map((c) => ({
          cells: [{ text: c.short || String(c.sha ?? '').slice(0, 7), mono: true }, c.message ?? '', c.author ?? '', date(c.date)],
          actions: [{ label: 'Review', ask: `Review commit ${c.sha} of ${name}` }],
        })),
      }
    },

    list_reviews: async (r, a) => {
      const rows = list(r, 'reviews')
      const pid = await idOf(a.project)
      return {
        type: 'table',
        title: `Code reviews of ${await nameOf(a.project)}`,
        columns: ['Review', 'Title', 'Result', 'Findings'],
        rows: rows.slice(0, 12).map((x) => ({
          cells: [
            { text: x.code, mono: true, go: `p/${pid}/review/run/${x.ID}` },
            x.title ?? '',
            { text: x.status === 'done' ? (x.gate === 'fail' ? 'Changes needed' : 'Passed') : x.status, tone: x.status === 'failed' || x.gate === 'fail' ? 'bad' : x.status === 'done' ? 'ok' : 'info' },
            String(x.counts?.total ?? '—'),
          ],
          actions: [{ label: 'Open', go: `p/${pid}/review/run/${x.ID}` }],
        })),
        more: { label: 'All reviews', go: `p/${pid}/review` },
      }
    },

    review_findings: async (r, a) => {
      const pid = await idOf(a.project)
      const rv = r?.review ?? {}
      const rows = list(r?.findings)
      return {
        type: 'table',
        title: `${rv.code ?? 'Review'}: ${rows.length} finding${rows.length === 1 ? '' : 's'}`,
        columns: ['Severity', 'Finding', 'Where'],
        rows: rows.slice(0, 12).map((f) => ({
          cells: [{ text: f.severity, tone: SEV_TONE[f.severity] }, `${f.message ?? ''}${f.rule ? ` (${f.rule})` : ''}`, { text: `${f.file ?? ''}${f.line ? ':' + f.line : ''}`, mono: true }],
        })),
        more: rv.ID ? { label: 'Open the review', go: `p/${pid}/review/run/${rv.ID}` } : undefined,
      }
    },

    project_rules: async (r, a) => {
      const pid = await idOf(a.project)
      return {
        type: 'table',
        title: `Rules of ${await nameOf(a.project)} (${r?.enabled ?? 0} of ${r?.rules ?? 0} on)`,
        columns: ['Rule', 'Title', 'Severity'],
        rows: list(r?.sample).map((x) => ({ cells: [{ text: x.code, mono: true }, x.title ?? '', { text: x.severity, tone: SEV_TONE[x.severity] }] })),
        more: { label: 'Guidelines and rules', go: `p/${pid}/settings/guidelines` },
      }
    },

    testing_status: async (r, a) => {
      const pid = await idOf(a.project)
      const req = r?.requirements ?? {}
      const c = r?.cases ?? {}
      const res = c.results ?? {}
      return {
        type: 'card',
        icon: 'lab',
        title: `Testing of ${await nameOf(a.project)}`,
        tone: res.failed ? 'bad' : c.total ? 'ok' : 'none',
        kpis: [
          { label: 'Requirements', value: req.total ?? 0, go: `p/${pid}/test?tab=requirements` },
          { label: 'Covered', value: pct(req.coveragePct), go: `p/${pid}/test?tab=matrix`, tone: (req.coveragePct ?? 0) >= 80 ? 'ok' : 'warn' },
          { label: 'Test cases', value: c.total ?? 0, go: `p/${pid}/test?tab=cases` },
          { label: 'Passed', value: res.passed ?? 0, tone: 'ok' },
          { label: 'Failed', value: res.failed ?? 0, tone: res.failed ? 'bad' : 'none' },
          { label: 'Automated', value: pct(c.automationPct), go: `p/${pid}/test?tab=automation` },
        ],
        actions: [{ label: 'Create a test run', ask: `Create a test run for ${await nameOf(a.project)}` }, { label: 'Open Testing', go: `p/${pid}/test`, primary: true }],
      }
    },

    list_test_cases: async (r, a) => {
      const pid = await idOf(a.project)
      return {
        type: 'table',
        title: `Test cases of ${await nameOf(a.project)}`,
        columns: ['Case', 'Title', 'Priority', 'Last result'],
        rows: list(r).filter((x) => typeof x === 'object').slice(0, 15).map((x) => ({ cells: [{ text: x.code, mono: true }, x.title ?? '', x.priority ?? '', { text: x.lastResult ?? 'not run', tone: x.lastResult === 'passed' ? 'ok' : x.lastResult === 'failed' ? 'bad' : 'none' }] })),
        more: { label: 'All test cases', go: `p/${pid}/test?tab=cases` },
      }
    },

    list_runs: async (r, a) => {
      const pid = await idOf(a.project)
      const rows = list(r, 'runs').filter((x) => typeof x === 'object')
      if (!rows.length) return { type: 'card', icon: 'play', title: 'No test run yet', actions: [{ label: 'Create a test run', ask: `Create a test run for ${await nameOf(a.project)}`, primary: true }] }
      return {
        type: 'table',
        title: `Test runs of ${await nameOf(a.project)}`,
        columns: ['Run', 'Status', 'Progress', 'Passed / failed'],
        rows: rows.slice(0, 12).map((x) => ({
          cells: [{ text: x.name, go: `p/${pid}/test/run/${x.ID}` }, x.status ?? '', pct(x.progress), { text: `${x.counts?.passed ?? 0} / ${x.counts?.failed ?? 0}`, tone: x.counts?.failed ? 'bad' : 'ok' }],
          actions: [{ label: 'Open', go: `p/${pid}/test/run/${x.ID}` }],
        })),
      }
    },

    readiness_status: async (r, a) => {
      const pid = await idOf(a.project)
      const name = await nameOf(a.project)
      if (!r?.total)
        return { type: 'card', icon: 'task', title: `${name} is not scanned yet`, subtitle: r?.hasFiles === false ? 'Its files are needed first.' : 'A scan of the CAP project drafts the go-live checklist.', tone: 'warn', actions: [{ label: 'Scan now', ask: `Scan readiness of ${name}`, primary: true }] }
      return {
        type: 'card',
        icon: 'flight',
        title: `Go-live readiness of ${name}`,
        subtitle: r.outdated ? 'The files changed since the last scan: scan again.' : '',
        tone: r.broken ? 'bad' : r.open ? 'warn' : 'ok',
        kpis: [
          { label: 'Done', value: pct(r.progress), tone: r.progress >= 100 ? 'ok' : 'warn' },
          { label: 'Items', value: r.total },
          { label: 'Open', value: r.open ?? 0, tone: r.open ? 'warn' : 'ok', go: `p/${pid}/golive?tab=checklist` },
          { label: 'Broken', value: r.broken ?? 0, tone: r.broken ? 'bad' : 'ok', go: `p/${pid}/golive?tab=checklist` },
        ],
        actions: [{ label: 'Open checklist', go: `p/${pid}/golive?tab=checklist`, primary: true }, ...(r.outdated ? [{ label: 'Scan again', ask: `Scan readiness of ${name}` }] : [])],
      }
    },

    cutover_status: async (r, a) => {
      const pid = await idOf(a.project)
      const name = await nameOf(a.project)
      const plans = list(r?.plans)
      if (!plans.length) return { type: 'card', icon: 'calendar', title: `${name} has no cutover plan`, actions: [{ label: 'Create a cutover plan', ask: `Create cutover plan for ${name}`, primary: true }] }
      return {
        type: 'table',
        title: `Cutover plans of ${name}`,
        columns: ['Plan', 'Type', 'Status', 'Start'],
        rows: plans.slice(0, 10).map((x) => ({ cells: [x.plan?.name ?? '', x.plan?.type ?? '', x.plan?.status ?? '', date(x.plan?.plannedStart) || '—'], actions: [{ label: 'Open', go: `p/${pid}/golive?tab=runbook` }] })),
      }
    },

    git_status: (r) => {
      const go = `p/${r.projectID}/files`
      const rows = list(r, 'changes')
      const current = r.pulled && !r.behind
      if (!rows.length)
        return {
          type: 'card',
          icon: 'tree',
          title: r.pulled ? (r.behind ? 'Git has newer commits' : 'Same as in Git') : 'Files not pulled yet',
          subtitle: `${r.repository ?? ''} · ${r.branch ?? ''}`,
          tone: current ? 'ok' : 'warn',
          actions: [current ? { label: 'Open Files', go } : { label: 'Pull from Git', ask: `Pull the files of ${r.project} from Git`, primary: true }],
        }
      const tones = { added: 'ok', modified: 'warn', deleted: 'bad' }
      return {
        type: 'table',
        title: `Not in Git yet: ${rows.length} file${rows.length === 1 ? '' : 's'} (${r.branch})${r.behind ? ' · Git has newer commits' : ''}`,
        columns: ['Change', 'File'],
        rows: rows.slice(0, 15).map((c) => ({ cells: [{ text: c.status, tone: tones[c.status] }, { text: c.path + (c.conflict ? ' (changed in Git too)' : ''), mono: true }] })),
        more: { label: 'Commit and push…', go: `${go}?push=1` },
      }
    },

    cutover_tasks: async (r, a) => {
      const rows = list(r, 'tasks')
      const tones = { done: 'ok', blocked: 'bad', running: 'info' }
      return {
        type: 'table',
        title: `${r.plan?.name ?? 'Cutover'}: ${r.total} task${r.total === 1 ? '' : 's'}`,
        columns: ['#', 'Task', 'Owner', 'Status'],
        rows: rows.slice(0, 20).map((t) => ({
          cells: [{ text: String(t.number), mono: true }, t.title, t.owner ?? '', { text: t.status, tone: tones[t.status] }],
          actions: rows.length > 1 ? [{ label: 'Explain', ask: `Explain task #${t.number} "${t.title}" of the cutover plan "${r.plan?.name}"` }] : [],
        })),
        more: { label: 'Open the runbook', go: `p/${await idOf(a.project)}/golive?tab=runbook` },
      }
    },

    readiness_items: async (r, a) => {
      const tones = { working: 'ok', broken: 'bad', open: 'warn' }
      return {
        type: 'table',
        title: `Readiness checklist: ${r.total} item${r.total === 1 ? '' : 's'}`,
        columns: ['Item', 'Category', 'Answer'],
        rows: list(r, 'items').slice(0, 15).map((x) => ({ cells: [x.title, x.category, { text: x.status, tone: tones[x.status] }] })),
        more: { label: 'Open the checklist', go: `p/${await idOf(a.project)}/golive?tab=checklist` },
      }
    },

    design_status: async (r, a) => {
      const pid = await idOf(a.project)
      return {
        type: 'card',
        icon: 'learning-assistant',
        title: `Design of ${await nameOf(a.project)}`,
        kpis: [
          { label: 'Recordings', value: list(r?.recordings).length, go: `p/${pid}/design?tab=recordings` },
          { label: 'Tours', value: list(r?.tours).length, go: `p/${pid}/design?tab=tours` },
          { label: 'Help sets', value: list(r?.help).length, go: `p/${pid}/design?tab=help` },
        ],
        actions: [{ label: 'Open the recorder', ask: 'Open the recorder' }],
      }
    },

    // ---- troubleshooting (diagnose.js)
    diagnose_project: (r) => {
      const checks = list(r, 'checks')
      if (!checks.length) return null
      const pid = r.project?.ID
      return {
        type: 'table',
        title: `Checks of ${r.project?.name ?? 'the project'}: ${r.errors ? `${r.errors} problem(s)` : 'no problem'}${r.warnings ? `, ${r.warnings} warning(s)` : ''}`,
        columns: ['State', 'Check', 'What to do'],
        rows: checks.slice(0, 14).map((c) => {
          const [area, section] = String(c.page ?? '').split('.')
          const go = pid && c.page ? linkOf(pid, area, section || '') : null
          return {
            cells: [{ text: STATE_TEXT[c.state] ?? c.state, tone: STATE_TONE[c.state] }, { text: c.detail ? `${c.title}: ${c.detail}` : c.title }, c.fix ?? ''],
            actions: go ? [{ label: 'Open', go }] : [],
          }
        }),
      }
    },

    recent_errors: (r) => {
      const rows = [...list(r?.server).map((e) => ({ ...e, where: 'server' })), ...list(r?.page).map((e) => ({ ...e, where: 'page' }))]
      if (!rows.length) return { type: 'card', icon: 'sys-enter-2', title: 'No errors found', subtitle: 'Neither the server nor this page reported a failure recently.', tone: 'ok', chips: [], kpis: [], fields: [], actions: [] }
      return {
        type: 'table',
        title: `Recent errors (${rows.length})`,
        columns: ['When', 'Where', 'What', 'Message'],
        rows: rows.slice(0, 15).map((e) => ({
          cells: [{ text: String(e.at ?? '').slice(11, 19), mono: true }, e.where, { text: e.where === 'server' ? `${e.service}.${e.event} ${e.status}` : `${e.kind}${e.method ? ' ' + e.method : ''}${e.url ? ' ' + e.url : ''}${e.status ? ' ' + e.status : ''}`, mono: true, tone: (e.status ?? 0) >= 500 || e.kind === 'error' ? 'bad' : 'warn' }, e.message ?? ''],
          actions: [],
        })),
      }
    },

    server_health: (r) => ({
      type: 'card',
      icon: 'it-host',
      title: 'QuickDev server',
      subtitle: `Version ${r.version || '—'} · up since ${String(r.upSince ?? '').slice(0, 16).replace('T', ' ')}`,
      tone: r.database?.ok === false ? 'bad' : r.lastDay?.requestErrors?.server ? 'warn' : 'ok',
      chips: [
        { text: r.database?.ok === false ? 'Database: not reachable' : `Database: ok (${r.database?.ms ?? '?'} ms)`, tone: r.database?.ok === false ? 'bad' : 'ok' },
        { text: r.ai?.on ? `AI: ${r.ai.label}` : 'AI: off', tone: r.ai?.on ? 'ok' : r.ai?.problem ? 'warn' : 'info' },
      ],
      kpis: [
        { label: 'Failed requests (24 h)', value: r.lastDay?.requestErrors?.total ?? 0, tone: r.lastDay?.requestErrors?.server ? 'bad' : 'none' },
        { label: 'Failed reviews', value: r.lastDay?.failedReviews ?? 0, tone: r.lastDay?.failedReviews ? 'warn' : 'none' },
        { label: 'Failed tour generations', value: r.lastDay?.failedTourGenerations ?? 0, tone: r.lastDay?.failedTourGenerations ? 'warn' : 'none' },
        { label: 'Failed file syncs', value: r.lastDay?.repositoriesWithFailedSync ?? 0, tone: r.lastDay?.repositoriesWithFailedSync ? 'warn' : 'none' },
      ],
      fields: [['Node.js', r.node ?? ''], ['Memory', `${r.memoryMB ?? '?'} MB`], ...(r.ai?.problem ? [['AI problem', r.ai.problem]] : [])],
      actions: r.lastDay?.requestErrors?.total ? [{ label: 'Show the errors', ask: 'Show the recent errors' }] : [],
    }),

    read_data: (r) => {
      const rows = list(r, 'rows')
      if (!rows.length) return null
      const cols = [...new Set(rows.flatMap((x) => Object.keys(x)))].filter((k) => !/^(ID|createdBy|modifiedBy|project_ID)$/.test(k)).slice(0, 5)
      return {
        type: 'table',
        title: `${r.table} (${r.shown} of ${r.count})`,
        columns: cols,
        rows: rows.slice(0, 15).map((x) => ({ cells: cols.map((k) => (x[k] == null ? '' : String(x[k]).slice(0, 120))), actions: [] })),
      }
    },

    search_docs: (r) => {
      const hits = list(r, 'results')
      if (!hits.length) return null
      return {
        type: 'docs',
        title: 'From the QuickDev guide',
        items: hits.slice(0, 3).map((h) => ({ title: h.title, text: h.text.length > 260 ? h.text.slice(0, 260) + '…' : h.text, source: h.source, action: h.page ? { label: `Open ${h.pageLabel || 'page'}`, page: h.page } : null })),
      }
    },
  }

  /** The block of one tool result, or null. A page link of the guide ({ area, section }) needs the open project. */
  async function view(tool, result, args = {}, context = {}) {
    const fn = VIEWS[tool]
    if (!fn || result == null) return null
    try {
      const block = await fn(result, args)
      if (block?.type === 'docs') for (const it of block.items) if (it.action?.page) it.action = pageAction(it.action, context)
      return block
    } catch {
      return null
    }
  }

  return { view, has: (tool) => !!VIEWS[tool], tools: Object.keys(VIEWS) }
}

/** A guide's page link as a button: a page of a project needs a project (the open one, or the agent asks). */
function pageAction({ label, page }, context) {
  const [area, section] = String(page).split('.')
  if (area === 'home') return { label, go: '' }
  if (!context.projectID) return { label, ask: `Open ${section || area}` }
  const go = linkOf(context.projectID, area, section || '')
  return go === null ? null : { label, go }
}

export { projectCard }
