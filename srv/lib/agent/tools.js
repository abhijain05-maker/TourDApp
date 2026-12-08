// QuickDev Agent: the tools. Every tool works through the area services (TourService, QTestService, ReviewService,
// QuickDevService) in the request of the user, so the agent can do exactly what the user may do, nothing more.
//
//   read  : runs at once, the result goes back to the model
//   write : changes data: the user confirms first (a card in the chat), then agentConfirm runs it
//   ui    : runs in the browser (opens a page, the recorder, the help)
//
// Git tokens never pass through here: a private repository is connected in the form (a ui tool opens it); only a
// public repository, which needs no token, can be connected by the agent.
import cds from '@sap/cds'
import { searchDocs } from './knowledge.js'
import { diagnosticTools } from './diagnose.js'
import { workTools } from './work-tools.js'

const parse = (s, fallback = null) => {
  if (s && typeof s === 'object') return s
  try {
    return s ? JSON.parse(s) : fallback
  } catch {
    return fallback
  }
}

// fields that are big and say nothing to the model
const BULKY = new Set(['patch', 'patches', 'content', 'snapshot', 'definition', 'raw', 'inventory', 'steps', 'files', 'diff', 'code', 'source', 'html', 'prompt', 'token', 'tokenHash', 'evidence'])
const KEEP_CODE = new Set(['code']) // a review code (RV-003) is short: kept when it is a short string

/** A copy of a service answer that is small enough for the model: no bulky fields, short lists and texts. */
export function compact(value, depth = 0) {
  if (value == null) return value
  if (typeof value === 'string') return value.length > 400 ? value.slice(0, 400) + '…' : value
  if (typeof value !== 'object') return value
  if (depth > 4) return Array.isArray(value) ? `[${value.length} items]` : '{…}'
  if (Array.isArray(value)) {
    const out = value.slice(0, 15).map((v) => compact(v, depth + 1))
    if (value.length > 15) out.push(`… and ${value.length - 15} more`)
    return out
  }
  const out = {}
  for (const [k, v] of Object.entries(value)) {
    if (BULKY.has(k) && !(KEEP_CODE.has(k) && typeof v === 'string' && v.length < 40)) continue
    if (v === null || v === undefined || v === '') continue
    out[k] = compact(v, depth + 1)
  }
  return out
}

/** The links of QuickDev (the same as app/quickdev/util/Areas.js). */
export const SECTIONS = {
  overview: { '': '' },
  spec: { documents: '/spec', new: '/spec/new', library: '/spec/library', '': '/spec' },
  design: { recordings: '/design?tab=recordings', tours: '/design?tab=tours', help: '/design?tab=help', '': '/design' },
  testing: { dashboard: '/test', requirements: '/test?tab=requirements', cases: '/test?tab=cases', coverage: '/test?tab=matrix', runs: '/test?tab=runs', automation: '/test?tab=automation', scripts: '/test/scripts', setup: '/test?tab=setup', '': '/test' },
  review: { reviews: '/review', '': '/review' },
  golive: { readiness: '/golive?tab=readiness', checklist: '/golive?tab=checklist', cutover: '/golive?tab=cutover', runbook: '/golive?tab=runbook', '': '/golive' },
  files: { '': '/files' },
  settings: { guidelines: '/settings/guidelines', '': '/settings' },
}

export function linkOf(projectID, area, section) {
  if (area === 'home' || !area) return ''
  // the rules moved from Review to the project's settings
  if ((area === 'review' && section === 'rules') || area === 'guidelines' || area === 'rules') return `p/${projectID}/settings/guidelines`
  const a = SECTIONS[area]
  if (!a) return null
  const tail = a[section || ''] ?? a['']
  return `p/${projectID}${tail}`
}

class ToolError extends Error {}

/**
 * The tools of one agent turn. `ask(service, event, data)` calls an area service as the user.
 * `providerId` is the AI provider of .env: the AI actions the agent starts use it as well.
 * `inTx(fn)` runs one tool call in a transaction of its own. A turn with AI runs in the background and waits long for
 * the model: no database connection may be held meanwhile (SQLite has one), so every tool call opens and closes its
 * own. In a request (the agent without AI, a confirmed change) the default runs in the request's transaction.
 * `pageErrors`: the errors of the user's open page (checked by diagnostics.pageErrorsOf); `userId`: who asks.
 */
export function createTools({ ask, providerId = 'rules', inTx = (fn) => fn(), pageErrors = [], userId = null }) {
  const T = cds.entities('tourd')
  const askJson = async (service, event, data) => parse(await ask(service, event, data))
  let projectsCache = null
  // read once per turn, before any tool runs (a tool must not open a second transaction inside its own)
  const projects = async () => (projectsCache ??= await inTx(() => SELECT.from(T.Projects).columns('ID', 'name', 'description', 'appId', 'modifiedAt').orderBy('modifiedAt desc')))

  /** A project from what the user or the model said: its ID, its name, or a part of its name. */
  const project = async (ref) => {
    const r = String(ref ?? '').trim()
    if (!r) throw new ToolError('Which project? Give "project" (its name or ID).')
    const all = await projects()
    const low = r.toLowerCase()
    const hit =
      all.find((p) => p.ID === r) ??
      all.find((p) => p.name.toLowerCase() === low) ??
      all.find((p) => p.name.toLowerCase().includes(low)) ??
      all.find((p) => low.includes(p.name.toLowerCase()))
    if (!hit) throw new ToolError(`There is no project "${r}". The projects are: ${all.map((p) => p.name).join(', ') || 'none yet'}.`)
    return hit
  }

  const review = async (p, ref) => {
    const list = parse(await ask('ReviewService', 'listReviews', { projectID: p.ID }), [])
    const reviews = Array.isArray(list) ? list : (list?.reviews ?? [])
    const r = String(ref ?? 'latest').trim().toLowerCase()
    const hit = !r || r === 'latest' ? reviews[0] : reviews.find((x) => x.ID === ref || String(x.code).toLowerCase() === r || String(x.ref) === r.replace(/^#/, ''))
    if (!hit) throw new ToolError(reviews.length ? `There is no review "${ref}" in ${p.name}. The latest are: ${reviews.slice(0, 5).map((x) => `${x.code} (${x.title})`).join(', ')}.` : `${p.name} has no review yet.`)
    return hit
  }

  const P = { project: { type: 'string', required: true, desc: 'project name or ID' } }
  const P_OPT = { project: { type: 'string', desc: 'project name or ID' } }

  /** name, kind, description, params, run(args) → result; write tools also: confirm(args) → card, done(result) → text + ui */
  const TOOLS = [
    // ------------------------------------------------------------------ read
    {
      name: 'list_projects',
      kind: 'read',
      description: 'All projects with their stage (spec, files, design, review, testing, golive, live; steps in skipSteps are left out for that project) and health.',
      params: {},
      run: async () => {
        const home = await askJson('QuickDevService', 'home', {})
        return (home?.projects ?? []).map((p) => ({ ID: p.ID, name: p.name, appId: p.appId, stage: p.stage, skipSteps: p.skipSteps, health: p.health, spec: p.spec, design: p.design, testing: p.testing, review: p.review, golive: p.golive }))
      },
    },
    {
      name: 'project_status',
      kind: 'read',
      description: 'Where a project stands: every area (specification, design, testing, review, go-live) with its numbers, what needs attention, recent activity.',
      params: P,
      run: async ({ project: ref }) => {
        const p = await project(ref)
        const [home, dash] = await Promise.all([askJson('QuickDevService', 'home', {}), askJson('QuickDevService', 'dashboard', { projectID: p.ID })])
        const summary = (home?.projects ?? []).find((x) => x.ID === p.ID) ?? null
        return { project: { ID: p.ID, name: p.name }, summary: summary && { ...summary, ID: p.ID }, ...compact({ ...dash, project: undefined, ai: undefined }) }
      },
    },
    {
      name: 'design_status',
      kind: 'read',
      description: 'Recordings, guided tours and in-app help of a project (Design area).',
      params: P,
      run: async ({ project: ref }) => {
        const p = await project(ref)
        const [recordings, tours, help] = await Promise.all([
          SELECT.from(T.Recordings).columns('ID', 'name', 'purpose', 'createdAt').where({ project_ID: p.ID }).orderBy('createdAt desc').limit(20),
          SELECT.from(T.Tours).columns('ID', 'name', 'version', 'generator', 'modifiedAt').where({ project_ID: p.ID }).orderBy('modifiedAt desc').limit(20),
          SELECT.from(T.HelpSets).columns('ID', 'name', 'modifiedAt').where({ project_ID: p.ID }).limit(10),
        ])
        return { project: p.name, recordings, tours, help }
      },
    },
    {
      name: 'repository_status',
      kind: 'read',
      description: 'The Git repository of a project (GitHub or Azure DevOps; public or private; branch, folder), whether its files were pulled (sync), its review settings and numbers. connection null: none connected.',
      params: P,
      run: async ({ project: ref }) => {
        const p = await project(ref)
        return compact(await askJson('ReviewService', 'projectInfo', { projectID: p.ID }))
      },
    },
    {
      name: 'list_pull_requests',
      kind: 'read',
      description: 'Pull requests of the connected repository.',
      params: { ...P, state: { type: 'string', enum: ['open', 'closed', 'all'], desc: 'default open' } },
      run: async ({ project: ref, state }) => {
        const p = await project(ref)
        return compact(await askJson('ReviewService', 'pulls', { projectID: p.ID, state: state || 'open' }))
      },
    },
    {
      name: 'list_branches',
      kind: 'read',
      description: 'Branches of the connected repository.',
      params: P,
      run: async ({ project: ref }) => compact(await askJson('ReviewService', 'branches', { projectID: (await project(ref)).ID })),
    },
    {
      name: 'list_commits',
      kind: 'read',
      description: 'Latest commits of a branch (default branch when none is given).',
      params: { ...P, branch: { type: 'string' } },
      run: async ({ project: ref, branch }) => compact(await askJson('ReviewService', 'commits', { projectID: (await project(ref)).ID, branch: branch || null })),
    },
    {
      name: 'list_reviews',
      kind: 'read',
      description: 'Code reviews of a project, newest first, with their findings count and status.',
      params: P,
      run: async ({ project: ref }) => compact(await askJson('ReviewService', 'listReviews', { projectID: (await project(ref)).ID })),
    },
    {
      name: 'review_findings',
      kind: 'read',
      description: 'One review: summary and its findings (rule, severity, file, line, message).',
      params: { ...P, review: { type: 'string', desc: 'review code like RV-003, pull request number, or "latest"' } },
      run: async ({ project: ref, review: rref }) => {
        const p = await project(ref)
        const r = await review(p, rref)
        const full = await askJson('ReviewService', 'getReview', { ID: r.ID })
        const findings = (full?.findings ?? []).map((f) => ({ severity: f.severity, rule: f.ruleCode || f.ruleTitle, file: f.path || f.file, line: f.line, message: f.title, state: f.state }))
        return { review: compact({ ...(full?.review ?? r), findings: undefined }), findings: compact(findings) }
      },
    },
    {
      name: 'project_rules',
      kind: 'read',
      description: 'The guidelines and rules a project is reviewed against (every project, often every client, has its own), and the rule packs that can be added.',
      params: P,
      run: async ({ project: ref }) => {
        const p = await project(ref)
        const [meta, rules, docs] = await Promise.all([askJson('ReviewService', 'reviewMeta', {}), askJson('ReviewService', 'listRules', { projectID: p.ID }), askJson('ReviewService', 'listGuidelines', { projectID: p.ID })])
        const list = Array.isArray(rules) ? rules : []
        return {
          project: p.name,
          packs: (meta?.packs ?? []).map((x) => ({ id: x.id, label: x.label, rules: x.rules })),
          rules: list.length,
          enabled: list.filter((r) => r.enabled !== false).length,
          guidelines: (Array.isArray(docs) ? docs : []).map((d) => ({ name: d.name, rules: d.rules })),
          sample: compact(list.slice(0, 12).map((r) => ({ code: r.code, title: r.title, severity: r.severity, enabled: r.enabled }))),
        }
      },
    },
    {
      name: 'testing_status',
      kind: 'read',
      description: 'Testing of a project: requirements, test cases, coverage, runs, automation.',
      params: P,
      run: async ({ project: ref }) => compact(await askJson('QTestService', 'dashboard', { projectID: (await project(ref)).ID })),
    },
    {
      name: 'list_test_cases',
      kind: 'read',
      description: 'Test cases of a project (code, title, priority, status, last result).',
      params: P,
      run: async ({ project: ref }) => {
        const rows = parse(await ask('QTestService', 'listCases', { projectID: (await project(ref)).ID }), [])
        const list = Array.isArray(rows) ? rows : (rows?.cases ?? [])
        return compact(list.map((c) => ({ code: c.code, title: c.title, priority: c.priority, status: c.status, kind: c.kind, automation: c.automation, lastResult: c.lastResult })))
      },
    },
    {
      name: 'list_runs',
      kind: 'read',
      description: 'Test runs of a project with their results.',
      params: P,
      run: async ({ project: ref }) => compact(await askJson('QTestService', 'listRuns', { projectID: (await project(ref)).ID })),
    },
    {
      name: 'readiness_status',
      kind: 'read',
      description: 'Go-live readiness: the checklist drawn from a scan of the CAP project, per category, open and needing attention.',
      params: P,
      run: async ({ project: ref }) => compact(await askJson('TourService', 'readinessSummary', { projectID: (await project(ref)).ID })),
    },
    {
      name: 'cutover_status',
      kind: 'read',
      description: 'Cutover plans of a project (the runbook of the move to production) with their numbers.',
      params: P,
      run: async ({ project: ref }) => compact(await askJson('TourService', 'cutoverOverview', { projectID: (await project(ref)).ID })),
    },
    // troubleshooting (diagnose.js): fixed checks, recent errors, the data model read only, the server's state
    ...diagnosticTools({ ask, askJson: (service, event, data) => askJson(service, event, data).catch(() => null), project: (ref) => project(ref), pageErrors, userId }),
    // Git, the tasks of a cutover plan, the readiness items (work-tools.js): read and write
    ...workTools({ ask, askJson, project: (ref) => project(ref), ToolError }),
    {
      name: 'search_docs',
      kind: 'read',
      description: 'Searches the QuickDev guide and help (how to do something, what a page or setting does, what an error means). Use it for every how-to or what-is question and answer from it.',
      params: { query: { type: 'string', required: true, desc: 'a few words, e.g. "connect private repository token"' } },
      run: async ({ query }) => ({ query, results: searchDocs(query, { root: cds.root }) }),
    },

    // ------------------------------------------------------------------ write (confirmed by the user)
    {
      name: 'create_project',
      kind: 'write',
      description:
        'Creates a project (one SAPUI5/CAP app). Ask for the name when the user gave none (a repository name is a good default). repoUrl: a PUBLIC GitHub/Azure DevOps repository to take the files from (a private one is connected afterwards in Settings: connect_repository). packs: rule packs for code review, comma separated (security, cap, ui5, js). copyRulesFrom: a project whose guidelines to copy (same client).',
      params: { name: { type: 'string', required: true }, description: { type: 'string' }, repoUrl: { type: 'string' }, branch: { type: 'string' }, folder: { type: 'string' }, packs: { type: 'string' }, copyRulesFrom: { type: 'string' } },
      confirm: async (a) => {
        const packs = packsOf(a.packs)
        const from = a.copyRulesFrom ? (await project(a.copyRulesFrom)).name : null
        return {
          title: 'Create project',
          lines: [
            ['Name', a.name],
            ['Description', a.description || '—'],
            ['Code', a.repoUrl ? `${a.repoUrl} (public)${a.branch ? ' · ' + a.branch : ''}${a.folder ? ' · ' + a.folder : ''}` : 'connect later'],
            ['Guidelines', [packs.length ? `rule packs ${packs.join(', ')}` : '', from ? `copied from ${from}` : ''].filter(Boolean).join('; ') || 'add later'],
          ],
          button: 'Create',
        }
      },
      run: async (a) => {
        const n = String(a.name ?? '').trim()
        if (!n) throw new ToolError('A project needs a name')
        const tour = await cds.connect.to('TourService')
        const ID = cds.utils.uuid()
        await tour.run(INSERT.into(tour.entities.Projects).entries({ ID, name: n.slice(0, 120), description: a.description ? String(a.description).slice(0, 500) : null }))
        if (projectsCache) projectsCache.unshift({ ID, name: n, description: a.description ?? null })
        const out = { ID, name: n, project: n, notes: [] }
        if (a.repoUrl) {
          try {
            const c = await askJson('ReviewService', 'saveConnection', { projectID: ID, url: a.repoUrl, provider: null, token: null, access: 'public', branch: a.branch || '', folder: a.folder || '' })
            await ask('ReviewService', 'syncFiles', { projectID: ID })
            out.repo = c?.name
          } catch (e) {
            out.notes.push(`The repository is not connected: ${e.message}`)
            out.repoFailed = true
          }
        }
        for (const pack of packsOf(a.packs)) {
          try {
            await ask('ReviewService', 'addPack', { projectID: ID, pack })
          } catch (e) {
            out.notes.push(`Rule pack ${pack}: ${e.message}`)
          }
        }
        if (a.copyRulesFrom) {
          try {
            const from = await project(a.copyRulesFrom)
            const r = await askJson('ReviewService', 'copyRules', { projectID: ID, fromProjectID: from.ID })
            out.copied = r?.added ?? 0
          } catch (e) {
            out.notes.push(`Copying the guidelines: ${e.message}`)
          }
        }
        return out
      },
      done: (r) => ({
        text: [
          `Project **${r.name}** is created.`,
          r.repo ? `Its files are being pulled from **${r.repo}** in the background.` : '',
          r.copied ? `${r.copied} rules copied.` : '',
          ...r.notes.map((x) => `- ${x}`),
        ]
          .filter(Boolean)
          .join(' '),
        ui: [{ type: 'go', hash: r.repoFailed ? `p/${r.ID}/settings` : `p/${r.ID}` }],
        refresh: true,
      }),
    },
    {
      name: 'connect_public_repository',
      kind: 'write',
      description: 'Connects a PUBLIC Git repository (no token) to a project and pulls its files. For a private repository use connect_repository (the user enters the token in the form).',
      params: { ...P, url: { type: 'string', required: true }, branch: { type: 'string' }, folder: { type: 'string', desc: 'the folder of the app in a repository with several apps' } },
      confirm: async (a) => ({ title: 'Connect repository', lines: [['Project', (await project(a.project)).name], ['Repository', `${a.url} (public, no token)`], ['Branch', a.branch || 'default branch'], ['Folder', a.folder || 'whole repository'], ['Then', 'pull its files (they replace the project’s files)']], button: 'Connect and pull' }),
      run: async (a) => {
        const p = await project(a.project)
        const c = await askJson('ReviewService', 'saveConnection', { projectID: p.ID, url: a.url, provider: null, token: null, access: 'public', branch: a.branch || '', folder: a.folder || '' })
        await ask('ReviewService', 'syncFiles', { projectID: p.ID })
        return { projectID: p.ID, project: p.name, repo: c?.name }
      },
      done: (r) => ({ text: `**${r.repo}** is connected to ${r.project}; its files are being pulled.`, ui: [{ type: 'go', hash: `p/${r.projectID}/files` }] }),
    },
    {
      name: 'pull_files',
      kind: 'write',
      description: 'Pulls the files of the project’s Git branch again. Changes made in QuickDev that are not pushed yet are kept. Needs a connected repository.',
      params: P,
      confirm: async (a) => {
        const p = await project(a.project)
        const info = await askJson('ReviewService', 'projectInfo', { projectID: p.ID })
        const c = info?.connection
        if (!c) throw new ToolError(`${p.name} has no Git repository yet: connect one first (connect_repository, or connect_public_repository for a public one).`)
        return { title: 'Pull files from Git', lines: [['Project', p.name], ['Repository', c.name], ['Branch', c.branch || '—'], ['Folder', c.folder || 'whole repository'], ['Note', 'changes not pushed yet are kept']], button: 'Pull files' }
      },
      run: async (a) => {
        const p = await project(a.project)
        const c = await askJson('ReviewService', 'syncFiles', { projectID: p.ID })
        return { projectID: p.ID, project: p.name, repo: c?.name, branch: c?.branch }
      },
      done: (r) => ({ text: `Pulling the files of **${r.repo}**${r.branch ? ` (${r.branch})` : ''} into ${r.project}. I tell you when they are in.`, ui: [{ type: 'go', hash: `p/${r.projectID}/files` }, { type: 'git', projectID: r.projectID }] }),
    },
    {
      name: 'start_review',
      kind: 'write',
      description: 'Starts a code review of a pull request, a commit or a range of commits against the project’s guidelines. Needs a connected repository (repository_status). kind pr needs number; commit needs sha; range needs base and head.',
      params: { ...P, kind: { type: 'string', enum: ['pr', 'commit', 'range'], required: true }, number: { type: 'number' }, sha: { type: 'string' }, base: { type: 'string' }, head: { type: 'string' } },
      confirm: async (a) => {
        const p = await project(a.project)
        const what = a.kind === 'pr' ? `Pull request #${a.number}` : a.kind === 'commit' ? `Commit ${String(a.sha).slice(0, 10)}` : `${a.base} … ${a.head}`
        return { title: 'Start code review', lines: [['Project', p.name], ['Review', what], ['Checked by', providerId === 'rules' ? 'Rules with a pattern (no AI)' : providerId]], button: 'Start review' }
      },
      run: async (a) => {
        const p = await project(a.project)
        const r = await askJson('ReviewService', 'startReview', { projectID: p.ID, kind: a.kind, number: a.number ? Number(a.number) : null, sha: a.sha || null, base: a.base || null, head: a.head || null, provider: providerId, model: null })
        return { projectID: p.ID, project: p.name, ID: r?.ID, code: r?.code, title: r?.title }
      },
      done: (r) => ({ text: `Review **${r.code || ''}** of ${r.project} is running. I opened it: the findings appear as the files are checked.`, ui: [{ type: 'go', hash: r.ID ? `p/${r.projectID}/review/run/${r.ID}` : `p/${r.projectID}/review` }] }),
    },
    {
      name: 'add_rule_pack',
      kind: 'write',
      description: 'Adds a ready-made rule pack (security, cap, ui5, js) to the guidelines of a project.',
      params: { ...P, pack: { type: 'string', enum: ['security', 'cap', 'ui5', 'js'], required: true } },
      confirm: async (a) => ({ title: 'Add rule pack', lines: [['Pack', a.pack], ['Project', (await project(a.project)).name]], button: 'Add rules' }),
      run: async (a) => {
        const p = await project(a.project)
        const r = await askJson('ReviewService', 'addPack', { projectID: p.ID, pack: a.pack })
        return { projectID: p.ID, project: p.name, pack: a.pack, added: r?.added ?? r?.count ?? null }
      },
      done: (r) => ({ text: `Rule pack **${r.pack}** added to ${r.project}${r.added != null ? ` (${r.added} rules)` : ''}.`, ui: [{ type: 'go', hash: `p/${r.projectID}/settings/guidelines` }] }),
    },
    {
      name: 'copy_rules',
      kind: 'write',
      description: 'Copies the guidelines and rules of another project (of the same client) into a project.',
      params: { ...P, from: { type: 'string', required: true, desc: 'the project to copy from' } },
      confirm: async (a) => ({ title: 'Copy guidelines', lines: [['From', (await project(a.from)).name], ['To', (await project(a.project)).name], ['Rules it has', 'kept (same code is left out)']], button: 'Copy' }),
      run: async (a) => {
        const p = await project(a.project)
        const from = await project(a.from)
        const r = await askJson('ReviewService', 'copyRules', { projectID: p.ID, fromProjectID: from.ID })
        return { projectID: p.ID, project: p.name, from: from.name, added: r?.added ?? 0, guidelines: r?.guidelines ?? 0 }
      },
      done: (r) => ({ text: `${r.added} rules${r.guidelines ? ` and ${r.guidelines} guideline document${r.guidelines === 1 ? '' : 's'}` : ''} copied from ${r.from} to **${r.project}**.`, ui: [{ type: 'go', hash: `p/${r.projectID}/settings/guidelines` }] }),
    },
    {
      name: 'scan_readiness',
      kind: 'write',
      description: 'Scans the uploaded files of a project and updates its go-live readiness checklist.',
      params: P,
      confirm: async (a) => ({ title: 'Scan for go-live readiness', lines: [['Project', (await project(a.project)).name]], button: 'Scan' }),
      run: async (a) => {
        const p = await project(a.project)
        const r = await askJson('TourService', 'scanReadiness', { projectID: p.ID })
        return { projectID: p.ID, project: p.name, ...compact(r) }
      },
      done: (r) => ({ text: `The readiness scan of ${r.project} is done.`, ui: [{ type: 'go', hash: `p/${r.projectID}/golive?tab=checklist` }] }),
    },
    {
      name: 'create_cutover_plan',
      kind: 'write',
      description: 'Creates a cutover plan (runbook of the move to production). fromReadiness drafts tasks from the readiness checklist.',
      params: { ...P, name: { type: 'string', required: true }, type: { type: 'string', enum: ['rehearsal', 'landscape', 'production'] }, fromReadiness: { type: 'boolean' } },
      confirm: async (a) => ({ title: 'Create cutover plan', lines: [['Project', (await project(a.project)).name], ['Name', a.name], ['Type', a.type || 'rehearsal'], ['Tasks from readiness', a.fromReadiness === false ? 'no' : 'yes']], button: 'Create plan' }),
      run: async (a) => {
        const p = await project(a.project)
        const r = await ask('TourService', 'createCutoverPlan', { projectID: p.ID, name: a.name, type: a.type || 'rehearsal', landscape: null, plannedStart: null, copyFrom: null, useActuals: false, fromReadiness: a.fromReadiness !== false })
        return { projectID: p.ID, project: p.name, ID: r?.ID, name: r?.name ?? a.name }
      },
      done: (r) => ({ text: `Cutover plan **${r.name}** is created.`, ui: [{ type: 'go', hash: `p/${r.projectID}/golive?tab=runbook` }] }),
    },
    {
      name: 'create_test_run',
      kind: 'write',
      description: 'Creates a test run with every active test case of a project.',
      params: { ...P, name: { type: 'string', required: true }, build: { type: 'string' }, environment: { type: 'string' } },
      confirm: async (a) => ({ title: 'Create test run', lines: [['Project', (await project(a.project)).name], ['Name', a.name], ['Build', a.build || '—'], ['Environment', a.environment || '—'], ['Cases', 'all active test cases']], button: 'Create run' }),
      run: async (a) => {
        const p = await project(a.project)
        const r = await askJson('QTestService', 'createRun', { projectID: p.ID, name: a.name, build: a.build || null, environment: a.environment || null, note: null, caseIDs: [], filter: null })
        return { projectID: p.ID, project: p.name, ID: r?.ID ?? r?.run?.ID, name: a.name }
      },
      done: (r) => ({ text: `Test run **${r.name}** is ready to execute.`, ui: [{ type: 'go', hash: r.ID ? `p/${r.projectID}/test/run/${r.ID}` : `p/${r.projectID}/test?tab=runs` }] }),
    },
    {
      name: 'generate_tour',
      kind: 'write',
      description: 'Generates a guided tour from a recording (Design area). recording: its name, ID, or "latest".',
      params: { ...P, recording: { type: 'string', required: true }, title: { type: 'string' } },
      confirm: async (a) => {
        const p = await project(a.project)
        const rec = await recordingOf(p, a.recording)
        return { title: 'Generate guided tour', lines: [['Project', p.name], ['Recording', rec.name], ['Title', a.title || '—'], ['Written by', providerId === 'rules' ? 'Rules (no AI)' : providerId]], button: 'Generate' }
      },
      run: async (a) => {
        const p = await project(a.project)
        const rec = await recordingOf(p, a.recording)
        const job = await ask('TourService', 'generateTour', { projectID: p.ID, recordingID: rec.ID, provider: providerId, model: null, title: a.title || null })
        return { projectID: p.ID, project: p.name, recording: rec.name, job: job?.ID, status: job?.status }
      },
      done: (r) => ({ text: `The tour from **${r.recording}** is being generated; it appears under Tours.`, ui: [{ type: 'go', hash: `p/${r.projectID}/design?tab=tours` }] }),
    },

    // ------------------------------------------------------------------ ui (run in the browser)
    {
      name: 'open_page',
      kind: 'ui',
      description:
        'Opens a page. area: home | overview | spec | design | testing | review | golive | files | settings. section (optional): spec (technical specifications, TechGen): documents, new, library (guidelines and Word templates for specifications); design: recordings, tours, help; testing: dashboard, requirements, cases, coverage, runs, automation, scripts, setup; review: reviews; golive: readiness, checklist, cutover, runbook; settings: guidelines (the project’s guidelines and rules).',
      params: { ...P_OPT, area: { type: 'string', required: true }, section: { type: 'string' } },
      run: async (a) => {
        const p = a.area === 'home' ? null : await project(a.project)
        const hash = linkOf(p?.ID, a.area, a.section)
        if (hash === null) throw new ToolError(`There is no area "${a.area}"`)
        return { type: 'go', hash }
      },
    },
    {
      name: 'open_review',
      kind: 'ui',
      description: 'Opens one review with its findings.',
      params: { ...P, review: { type: 'string', desc: 'review code, PR number or "latest"' } },
      run: async (a) => {
        const p = await project(a.project)
        const r = await review(p, a.review)
        return { type: 'go', hash: `p/${p.ID}/review/run/${r.ID}` }
      },
    },
    {
      name: 'connect_repository',
      kind: 'ui',
      description: 'Opens the project settings where the user connects the Git repository (GitHub or Azure DevOps; a private one with its access token). Never ask for a token in the chat.',
      params: P,
      run: async (a) => ({ type: 'go', hash: `p/${(await project(a.project)).ID}/settings` }),
    },
    { name: 'open_recorder', kind: 'ui', description: 'Opens the dialog of the browser extension (QuickDev Recorder) that records flows in the app.', params: {}, run: async () => ({ type: 'recorder' }) },
    { name: 'show_help', kind: 'ui', description: 'Shows the in-app help of the page that is open.', params: {}, run: async () => ({ type: 'help' }) },
  ]

  const packsOf = (v) => [...new Set(String(v ?? '').toLowerCase().split(/[\s,;]+/).filter((x) => ['security', 'cap', 'ui5', 'js'].includes(x)))]

  const recordingOf = async (p, ref) => {
    const rows = await SELECT.from(T.Recordings).columns('ID', 'name').where({ project_ID: p.ID }).orderBy('createdAt desc')
    const r = String(ref ?? 'latest').trim().toLowerCase()
    const hit = !r || r === 'latest' ? rows[0] : (rows.find((x) => x.ID === ref) ?? rows.find((x) => String(x.name).toLowerCase() === r) ?? rows.find((x) => String(x.name).toLowerCase().includes(r)))
    if (!hit) throw new ToolError(rows.length ? `There is no recording "${ref}". The recordings are: ${rows.slice(0, 8).map((x) => x.name).join(', ')}.` : `${p.name} has no recording yet: record a flow with the browser extension first.`)
    return hit
  }

  // every call of a tool in a transaction of its own (see inTx above)
  for (const t of TOOLS) {
    const { run, confirm } = t
    t.run = async (a) => {
      await projects()
      return inTx(() => run(a))
    }
    if (confirm) {
      t.confirm = async (a) => {
        await projects()
        return inTx(() => confirm(a))
      }
    }
  }
  const byName = Object.fromEntries(TOOLS.map((t) => [t.name, t]))

  /** Checks the arguments against the params; throws a ToolError the model can read and fix. */
  const check = (tool, args) => {
    const a = args && typeof args === 'object' ? { ...args } : {}
    for (const [k, p] of Object.entries(tool.params)) {
      const v = a[k]
      if ((v === undefined || v === null || v === '') && p.required) throw new ToolError(`${tool.name} needs "${k}"`)
      if (v !== undefined && v !== null && p.enum && !p.enum.includes(v)) throw new ToolError(`${tool.name}: "${k}" is one of ${p.enum.join(', ')}`)
    }
    return a
  }

  return {
    list: TOOLS,
    get: (name) => byName[name] ?? null,
    check,
    project,
    projects,
    ToolError,
  }
}

export { ToolError }
