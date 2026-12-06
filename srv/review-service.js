// QuickReview service, and the Git repository of a project. A project gets one repository (GitHub or Azure DevOps,
// public without a token or private with one): its files come from there (syncFiles, in the background) and a review
// reads a pull request, a commit or a range of commits of it, checks it against the project's enabled rules with the
// code checks and an AI (Gemini or SAP Generative AI Hub), and stores the findings. Reviews run in the background; the
// app polls reviewStatus(). The Git token is encrypted and never returned.
import cds from '@sap/cds'
import { registerAuthz } from './lib/service/authz.js'
import { getProvider, listProviders } from './lib/llm/provider.js'
import { scrub } from './lib/llm/secrets.js'
import { reviewMeta, DEFAULT_SETTINGS, DEFAULT_SKIP, SEVERITY_IDS, CATEGORY_IDS, PROVIDERS } from './lib/review/meta.js'
import { PACKS, packById } from './lib/review/packs.js'
import { connector, parseRepoUrl, RepoUrlError, GitError } from './lib/review/git/index.js'
import { encrypt, decrypt, hint } from './lib/review/secret.js'
import { matchesAny } from './lib/review/glob.js'
import { runReview, countFindings, gateOf } from './lib/review/engine.js'
import { checkProblem } from './lib/review/checks.js'
import { extractText, splitSections, draftRulesWithoutAi, GuidelineError } from './lib/review/guidelines.js'
import { proposeRules, dedupeCodes } from './lib/review/ai.js'
import { filesFromZip, normalizeFolder } from './lib/service/repo-files.js'
import { InputError as SourceError } from './lib/service/sources.js'

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql
const LOG = cds.log('quickreview')
const json = (v) => JSON.stringify(v)
const parse = (text, fallback) => {
  try {
    return text ? JSON.parse(text) : fallback
  } catch {
    return fallback
  }
}
const MAX_DIFF_CHARS = 3_000_000

class InputError extends Error {}

/** Who is acting: the login name, or nothing on an open local server. */
const actor = (req) => {
  const id = req.user?.id
  return id && id !== 'anonymous' && !String(id).startsWith('extension:') ? String(id).slice(0, 120) : null
}

const settingsOf = (conn) => {
  const s = parse(conn?.settings, {})
  return { ...DEFAULT_SETTINGS, ...s, gate: { ...DEFAULT_SETTINGS.gate, ...(s.gate ?? {}) } }
}

/** What the app may see of a connection (never the token). */
const publicConnection = (c) =>
  c && {
    ID: c.ID,
    provider: c.provider,
    providerLabel: PROVIDERS.find((p) => p.id === c.provider)?.label ?? c.provider,
    url: c.url,
    webUrl: safeWebUrl(c),
    owner: c.owner,
    space: c.space,
    repo: c.repo,
    name: [c.owner, c.space, c.repo].filter(Boolean).join(' / '),
    defaultBranch: c.defaultBranch,
    access: c.tokenEnc || c.tokenHint ? 'token' : 'public',
    branch: c.branch || c.defaultBranch || null,
    folder: c.folder || '',
    sync: c.syncStatus ? { status: c.syncStatus, text: c.syncText, at: c.syncedAt, sha: c.syncedSha, files: c.syncFiles } : null,
    tokenHint: c.tokenHint,
    status: c.status,
    statusText: c.statusText,
    checkedAt: c.checkedAt,
    settings: settingsOf(c),
  }

function safeWebUrl(c) {
  try {
    return parseRepoUrl(c.url, { provider: c.provider }).webUrl
  } catch {
    return c.url
  }
}

const repoOf = (c) => ({ ...parseRepoUrl(c.url, { provider: c.provider }), provider: c.provider })

export default class ReviewService extends cds.ApplicationService {
  init() {
    const { Connections, Guidelines, Rules, Reviews, Findings } = cds.entities('review')
    const { Projects } = cds.entities('tourd')
    registerAuthz(this)
    const inTx = (fn) => cds.tx({ user: cds.User.privileged }, fn)

    const guarded = (fn) => async (req) => {
      try {
        return await fn(req)
      } catch (e) {
        if (e instanceof InputError || e instanceof RepoUrlError || e instanceof GuidelineError || e instanceof SourceError) return req.reject(400, e.message)
        if (e instanceof GitError) return req.reject(e.status >= 400 && e.status < 500 ? (e.status === 401 || e.status === 403 ? 400 : e.status) : 502, e.message)
        throw e
      }
    }
    const on = (name, fn) => this.on(name, guarded(fn))

    const project = async (req, id) => (await SELECT.one.from(Projects).columns('ID', 'name', 'description').where({ ID: id })) ?? req.reject(404, `Project ${id} not found`)
    const connectionOf = (projectID) => SELECT.one.from(Connections).where({ project_ID: projectID })
    const needConnection = async (req, projectID) => {
      const c = await connectionOf(projectID)
      if (!c) throw new InputError('Connect the repository of this project first')
      return c
    }
    // a public repository has no token: it is read without one
    const gitFor = (c) => connector(repoOf(c), c.tokenEnc ? decrypt(c.tokenEnc) : null)

    /** Rules and guidelines belong to a project: each project (often each client) has its own. */
    const needProject = async (req) => {
      if (!req.data.projectID) throw new InputError('Rules and guidelines belong to a project: open the project first')
      return project(req, req.data.projectID)
    }

    /** The enabled rules of a project. */
    const effectiveRules = async (projectID) => {
      const rows = await SELECT.from(Rules).where({ project_ID: projectID, enabled: true })
      return rows.map((r) => ({ ...r, examples: parse(r.examples, null) }))
    }

    // a review that was running when the server stopped will not finish
    cds.once('served', () =>
      inTx(() => UPDATE(Reviews).set({ status: 'failed', error: 'The server stopped during the review. Run it again.', progress: 100 }).where({ status: 'running' })).catch((e) =>
        LOG.warn('could not close interrupted reviews', e.message),
      ),
    )

    // ------------------------------------------------------------------ reading

    this.on('reviewMeta', () => json(reviewMeta(PACKS)))
    this.on('providers', () => listProviders())

    on('overview', async () => {
      const [projects, conns, reviews, rules] = await Promise.all([
        SELECT.from(Projects).columns('ID', 'name', 'description', 'createdAt', 'modifiedAt').orderBy('modifiedAt desc'),
        SELECT.from(Connections).columns('ID', 'project_ID', 'provider', 'url', 'owner', 'space', 'repo', 'defaultBranch', 'status', 'statusText', 'checkedAt', 'tokenHint', 'settings'),
        SELECT.from(Reviews).columns('ID', 'project_ID', 'code', 'kind', 'ref', 'title', 'status', 'gate', 'counts', 'author', 'createdAt', 'finishedAt').orderBy('createdAt desc'),
        SELECT.from(Rules).columns('project_ID', 'enabled'),
      ])
      return json({
        projects: projects.map((p) => {
          const mine = reviews.filter((r) => r.project_ID === p.ID)
          const last = mine[0]
          const open = mine.filter((r) => r.status === 'done').reduce((n, r) => n + (parse(r.counts, {}).total ?? 0), 0)
          return {
            ...p,
            connection: publicConnection(conns.find((c) => c.project_ID === p.ID)),
            rules: rules.filter((r) => r.project_ID === p.ID && r.enabled).length,
            projectRules: rules.filter((r) => r.project_ID === p.ID).length,
            reviews: mine.length,
            findings: open,
            last: last ? { ...last, counts: parse(last.counts, null) } : null,
          }
        }),
      })
    })

    on('projectInfo', async (req) => {
      const p = await project(req, req.data.projectID)
      const [conn, rules, reviews] = await Promise.all([
        connectionOf(p.ID),
        effectiveRules(p.ID),
        SELECT.from(Reviews).columns('ID', 'status', 'gate', 'counts').where({ project_ID: p.ID }),
      ])
      return json({
        project: p,
        connection: publicConnection(conn),
        rules: rules.length,
        reviews: reviews.length,
        running: reviews.filter((r) => r.status === 'running').length,
        passed: reviews.filter((r) => r.gate === 'pass').length,
      })
    })

    on('branches', async (req) => {
      const c = await needConnection(req, req.data.projectID)
      return json(await gitFor(c).branches())
    })

    on('pulls', async (req) => {
      const c = await needConnection(req, req.data.projectID)
      return json(await gitFor(c).pulls({ state: req.data.state || 'open' }))
    })

    on('commits', async (req) => {
      const c = await needConnection(req, req.data.projectID)
      return json(await gitFor(c).commits({ branch: req.data.branch || c.defaultBranch || undefined, top: 50 }))
    })

    on('listReviews', async (req) => {
      await project(req, req.data.projectID)
      const rows = await SELECT.from(Reviews)
        .columns('ID', 'code', 'seq', 'kind', 'ref', 'title', 'url', 'branch', 'author', 'authorEmail', 'files', 'skipped', 'additions', 'deletions', 'provider', 'model', 'status', 'progress', 'phase', 'error', 'counts', 'gate', 'startedAt', 'finishedAt', 'createdAt', 'ranBy')
        .where({ project_ID: req.data.projectID })
        .orderBy('seq desc')
      return json(rows.map((r) => ({ ...r, counts: parse(r.counts, null) })))
    })

    on('getReview', async (req) => {
      const r = await SELECT.one.from(Reviews).where({ ID: req.data.ID })
      if (!r) return req.reject(404, 'This review does not exist (any more)')
      const [findings, conn, p] = await Promise.all([
        SELECT.from(Findings).where({ review_ID: r.ID }).orderBy('seq'),
        connectionOf(r.project_ID),
        SELECT.one.from(Projects).columns('ID', 'name').where({ ID: r.project_ID }),
      ])
      return json({
        ...r,
        counts: parse(r.counts, null),
        summary: parse(r.summary, null),
        usage: parse(r.usage, null),
        commits: parse(r.commits, []),
        diff: parse(r.diff, { files: [], skipped: [] }),
        findings,
        connection: publicConnection(conn),
        project: p,
      })
    })

    on('reviewStatus', async (req) => {
      const r = await SELECT.one.from(Reviews).columns('ID', 'status', 'progress', 'phase', 'error', 'counts', 'gate').where({ ID: req.data.ID })
      if (!r) return req.reject(404, 'This review does not exist (any more)')
      return json({ ...r, counts: parse(r.counts, null) })
    })

    on('listRules', async (req) => {
      const pid = req.data.projectID
      if (!pid) return json([])
      const rows = await SELECT.from(Rules).where({ project_ID: pid }).orderBy('code')
      const docs = await SELECT.from(Guidelines).columns('ID', 'name').where({ project_ID: pid })
      const docName = new Map(docs.map((d) => [d.ID, d.name]))
      return json(
        rows.map((r) => ({
          ...r,
          scope: 'project',
          examples: parse(r.examples, null),
          guidelineName: r.guideline_ID ? docName.get(r.guideline_ID) ?? null : null,
          checkProblem: checkProblem(r.check, r.checkFlags),
        })),
      )
    })

    on('listGuidelines', async (req) => {
      const pid = req.data.projectID
      const columns = ['ID', 'project_ID', 'name', 'kind', 'size', 'sections', 'warning', 'createdAt']
      if (!pid) return json([])
      const rows = await SELECT.from(Guidelines).columns(...columns).where({ project_ID: pid }).orderBy('createdAt desc')
      const counts = await SELECT.from(Rules).columns('guideline_ID', 'count(*) as n').where({ project_ID: pid }).groupBy('guideline_ID')
      const n = new Map(counts.map((c) => [c.guideline_ID, Number(c.n)]))
      return json(rows.map((g) => ({ ...g, scope: 'project', rules: n.get(g.ID) ?? 0 })))
    })

    // ------------------------------------------------------------------ the repository

    /**
     * The repository as the user entered it, tested before anything is stored. access: public (no token; only a public
     * repository can be read so) | token (the token entered, or the stored one when it is left empty) | nothing (a token
     * when one is entered or stored, else public).
     */
    const repoInput = async (data, existing) => {
      const repo = parseRepoUrl(data.url, { provider: data.provider || undefined })
      if (data.provider && data.provider !== repo.provider)
        throw new InputError(`This is an address of ${repo.provider === 'azure' ? 'Azure DevOps' : 'GitHub'}, not ${data.provider === 'azure' ? 'Azure DevOps' : 'GitHub'}`)
      if (data.access && !['public', 'token'].includes(data.access)) throw new InputError('Access is public or token')
      let token = String(data.token ?? '').trim()
      if (data.access === 'public') token = ''
      else if (!token && existing?.tokenEnc) token = decrypt(existing.tokenEnc) // the address changed, the token stays
      else if (!token && data.access === 'token') throw new InputError('Enter the access token')
      const info = await connector(repo, token || null).test()
      return { repo, token, info }
    }

    on('checkRepository', async (req) => {
      const { repo, token, info } = await repoInput(req.data, null)
      let branches = []
      try {
        branches = (await connector(repo, token || null).branches()).map((b) => b.name).slice(0, 100)
      } catch {
        /* the branches are a help, not a must */
      }
      return json({ provider: repo.provider, name: info.name, defaultBranch: info.defaultBranch ?? null, private: !!info.private, access: token ? 'token' : 'public', url: info.url ?? null, branches })
    })

    on('saveConnection', async (req) => {
      const p = await project(req, req.data.projectID)
      const existing = await connectionOf(p.ID)
      const { repo, token, info } = await repoInput(req.data, existing)
      const branch = String(req.data.branch ?? '').trim().slice(0, 200)
      const row = {
        provider: repo.provider,
        url: String(req.data.url).trim().slice(0, 500),
        apiBase: repo.apiBase,
        owner: repo.owner,
        space: repo.space,
        repo: repo.repo,
        defaultBranch: info.defaultBranch ?? null,
        tokenEnc: token ? encrypt(token) : null,
        tokenHint: token ? hint(token) : null,
        access: token ? 'token' : 'public',
        status: 'ok',
        statusText: `Connected to ${info.name}${token ? '' : ' (public, no token)'}`,
        checkedAt: new Date().toISOString(),
      }
      // branch and folder are kept when not sent (the review setup sends only address and token)
      if (req.data.branch !== undefined && req.data.branch !== null) row.branch = branch && branch !== info.defaultBranch ? branch : null
      if (req.data.folder !== undefined && req.data.folder !== null) row.folder = normalizeFolder(req.data.folder).replace(/\/$/, '') || null
      if (existing) await UPDATE(Connections, existing.ID).with(row)
      else await INSERT.into(Connections).entries({ ID: cds.utils.uuid(), project_ID: p.ID, settings: json({}), ...row })
      return json(publicConnection(await connectionOf(p.ID)))
    })

    // ------------------------------------------------------------------ the project's files from Git

    // projects whose files are being pulled right now (a "running" state left by a stopped server does not block)
    const SYNCING = (globalThis[Symbol.for('quickdev.repo.sync')] ??= new Set())

    on('syncFiles', async (req) => {
      const c = await needConnection(req, req.data.projectID)
      if (SYNCING.has(c.project_ID)) return json(publicConnection(c))
      SYNCING.add(c.project_ID)
      const branch = c.branch || c.defaultBranch || null
      const text = `Downloading ${branch ?? 'the default branch'}`
      await UPDATE(Connections, c.ID).with({ syncStatus: 'running', syncText: text })
      const user = { user: req.user, tenant: req.tenant, locale: req.locale }
      // after this request has given its transaction back: the download takes a while and holds no database connection
      req.on('succeeded', () => setImmediate(() => syncJob(c, user)))
      req.on('failed', () => SYNCING.delete(c.project_ID))
      return json(publicConnection({ ...c, syncStatus: 'running', syncText: text }))
    })

    const syncJob = async (c, { user, tenant, locale }) => {
      const set = (data) => inTx(() => UPDATE(Connections, c.ID).with(data)).catch((e) => LOG.warn('sync state not saved', e.message))
      try {
        const git = gitFor(c)
        const branch = c.branch || c.defaultBranch || (await git.test()).defaultBranch
        const sha = await git.headSha(branch)
        await set({ syncText: `Downloading ${branch} at ${sha.slice(0, 7)}` })
        const { zip, topFolder } = await git.archive(sha)
        const { files, ignored, tooLarge, folderFound } = filesFromZip(zip, { topFolder, folder: c.folder })
        if (!folderFound) throw new InputError(`There is no folder "${c.folder}" in ${branch}. Correct the folder in the settings.`)
        if (!files.length) throw new InputError(`${branch} has no files QuickDev can use${c.folder ? ` in ${c.folder}` : ''}`)
        await set({ syncText: `Importing ${files.length} files` })
        // as the user who asked, through TourService: the same checks as an upload
        const result = await cds.tx({ user, tenant, locale }, async () => {
          const tour = await cds.connect.to('TourService')
          return tour.send('importSources', { projectID: c.project_ID, files, replace: true })
        })
        const left = (result?.skipped ?? []).filter((x) => !x.expected).length + tooLarge.length
        await set({
          syncStatus: 'ok',
          syncText: `${result?.imported ?? files.length} files from ${branch}${ignored ? `, ${ignored} left out (build output, dependencies, secrets)` : ''}${left ? `, ${left} too large` : ''}`.slice(0, 1000),
          syncedAt: new Date().toISOString(),
          syncedSha: sha,
          syncFiles: result?.imported ?? files.length,
        })
      } catch (e) {
        LOG.warn('pulling the files failed:', e.message)
        await set({ syncStatus: 'failed', syncText: scrub(e.message).slice(0, 1000) })
      } finally {
        SYNCING.delete(c.project_ID)
      }
    }

    on('testConnection', async (req) => {
      const c = await needConnection(req, req.data.projectID)
      let status = 'ok'
      let statusText
      let defaultBranch = c.defaultBranch
      try {
        const info = await gitFor(c).test()
        statusText = `Connected to ${info.name}`
        defaultBranch = info.defaultBranch ?? defaultBranch
      } catch (e) {
        status = 'failed'
        statusText = scrub(e.message).slice(0, 500)
      }
      await UPDATE(Connections, c.ID).with({ status, statusText, defaultBranch, checkedAt: new Date().toISOString() })
      return json(publicConnection(await connectionOf(c.project_ID)))
    })

    on('deleteConnection', async (req) => {
      await DELETE.from(Connections).where({ project_ID: req.data.projectID })
      return true
    })

    on('saveSettings', async (req) => {
      const c = await needConnection(req, req.data.projectID)
      const data = parse(req.data.data, null)
      if (!data || typeof data !== 'object') throw new InputError('The settings are not valid JSON')
      const cur = settingsOf(c)
      const next = { ...cur }
      if (data.skip !== undefined) next.skip = (Array.isArray(data.skip) ? data.skip : String(data.skip).split(/[\n,]/)).map((s) => String(s).trim()).filter(Boolean).slice(0, 100)
      if (data.general !== undefined) next.general = !!data.general
      if (data.gate) next.gate = { blocker: Math.max(0, Number(data.gate.blocker ?? cur.gate.blocker) | 0), major: Math.max(0, Number(data.gate.major ?? cur.gate.major) | 0) }
      if (data.maxFiles !== undefined) next.maxFiles = Math.min(300, Math.max(1, Number(data.maxFiles) | 0))
      if (data.minConfidence !== undefined) {
        if (!['low', 'medium', 'high'].includes(data.minConfidence)) throw new InputError('Confidence is low, medium or high')
        next.minConfidence = data.minConfidence
      }
      await UPDATE(Connections, c.ID).with({ settings: json({ skip: next.skip, general: next.general, gate: next.gate, maxFiles: next.maxFiles, minConfidence: next.minConfidence }) })
      return json(publicConnection(await connectionOf(c.project_ID)))
    })

    // ------------------------------------------------------------------ reviews

    on('startReview', async (req) => {
      const p = await project(req, req.data.projectID)
      const c = await needConnection(req, p.ID)
      const { kind } = req.data
      if (!['pr', 'commit', 'range'].includes(kind)) throw new InputError('Choose a pull request, a commit or a range of commits')
      const what = { kind, number: req.data.number, sha: req.data.sha, base: req.data.base, head: req.data.head }
      if (kind === 'pr' && !(Number(what.number) > 0)) throw new InputError('Enter the number of the pull request')
      if (kind === 'commit' && !String(what.sha ?? '').trim()) throw new InputError('Enter the commit')
      if (kind === 'range' && (!String(what.base ?? '').trim() || !String(what.head ?? '').trim())) throw new InputError('Enter the first and the last commit of the range')

      const providerId = req.data.provider || 'rules'
      const provider = getProvider(providerId)
      if (!provider) throw new InputError(`Unknown AI provider ${providerId}`)
      if (providerId !== 'rules' && !provider.isConfigured()) throw new InputError(`${provider.label} is not set up on this server`)
      const rules = await effectiveRules(p.ID)
      if (providerId === 'rules' && !rules.some((r) => r.check)) throw new InputError('Without AI only rules with a pattern can be checked. Add a rule pack, or choose an AI provider.')
      const model = req.data.model || provider.defaultModel() || null
      if (providerId === 'sap-ai-core' && !model) throw new InputError('Choose the model for SAP Generative AI Hub (or set AICORE_MODEL)')

      const top = await SELECT.one.from(Reviews).columns('max(seq) as top').where({ project_ID: p.ID })
      const seq = (Number(top?.top) || 0) + 1
      const ID = cds.utils.uuid()
      const ref = kind === 'pr' ? String(Number(what.number)) : kind === 'commit' ? String(what.sha).trim() : `${String(what.base).trim()}...${String(what.head).trim()}`
      await INSERT.into(Reviews).entries({
        ID,
        project_ID: p.ID,
        seq,
        code: `RV-${String(seq).padStart(3, '0')}`,
        kind,
        ref: ref.slice(0, 300),
        title: kind === 'pr' ? `Pull request #${ref}` : kind === 'commit' ? `Commit ${ref.slice(0, 10)}` : `Range ${ref}`,
        provider: providerId,
        model,
        status: 'running',
        progress: 2,
        phase: 'Starting',
        startedAt: new Date().toISOString(),
        ranBy: actor(req),
        rulesUsed: rules.length,
      })
      req.on('succeeded', () => setImmediate(() => execute(ID, { conn: c, what, provider, model, rules, settings: settingsOf(c) })))
      return json({ ID, code: `RV-${String(seq).padStart(3, '0')}`, status: 'running' })
    })

    const execute = async (ID, { conn, what, provider, model, rules, settings }) => {
      const providerName = conn.provider === 'azure' ? 'Azure DevOps' : 'GitHub'
      const progress = ({ progress: value, phase }) => inTx(() => UPDATE(Reviews, ID).with({ progress: value, phase })).catch(() => {})
      try {
        await progress({ progress: 5, phase: `Reading the change from ${providerName}` })
        const skip = [...DEFAULT_SKIP, ...(settings.skip ?? [])]
        const change = await gitFor(conn).change(what, { filter: (path) => !matchesAny(path, skip) })
        await inTx(() =>
          UPDATE(Reviews, ID).with({
            ...(change.title ? { title: String(change.title).slice(0, 500) } : {}),
            url: change.url ?? null,
            branch: change.branch ?? null,
            baseRef: change.baseRef ?? null,
            headRef: change.headRef ?? null,
            author: String(change.author ?? '').slice(0, 200),
            authorEmail: String(change.authorEmail ?? '').slice(0, 300),
            commits: json((change.commits ?? []).slice(0, 250)),
            progress: 10,
            phase: `${change.files.length} changed file${change.files.length === 1 ? '' : 's'}`,
          }),
        )
        const complete = provider.id === 'rules' ? null : (r) => provider.complete(r)
        const result = await runReview({ change, rules, settings, complete, model, onProgress: progress })

        // a finding dismissed in an earlier review of this project stays dismissed
        const dismissed = await inTx(() => SELECT.from(Findings).columns('fingerprint', 'note').where({ project_ID: conn.project_ID, state: 'dismissed' }))
        const reasons = new Map(dismissed.map((d) => [d.fingerprint, d.note]))
        const rows = result.findings.map((f, i) => {
          const was = reasons.has(f.fingerprint)
          return {
            ID: cds.utils.uuid(),
            review_ID: ID,
            project_ID: conn.project_ID,
            seq: i + 1,
            ...f,
            state: was ? 'dismissed' : 'open',
            note: was ? `Dismissed in an earlier review${reasons.get(f.fingerprint) ? ': ' + reasons.get(f.fingerprint) : ''}`.slice(0, 1000) : null,
          }
        })
        const counts = countFindings(rows)
        let diff = json({ files: result.files, skipped: result.skipped })
        if (diff.length > MAX_DIFF_CHARS) diff = json({ files: result.files.map((f) => ({ ...f, patch: rows.some((r) => r.file === f.path) ? f.patch : '' })), skipped: result.skipped, trimmed: true })
        await inTx(async () => {
          if (rows.length) await INSERT.into(Findings).entries(rows)
          await UPDATE(Reviews, ID).with({
            status: 'done',
            progress: 100,
            phase: 'Done',
            files: result.files.length,
            skipped: result.skipped.length,
            additions: result.additions,
            deletions: result.deletions,
            counts: json(counts),
            gate: gateOf(counts, settings.gate),
            summary: json(result.summary),
            usage: json(result.usage),
            rulesUsed: result.rulesUsed,
            diff,
            finishedAt: new Date().toISOString(),
          })
        })
      } catch (e) {
        LOG.warn('review failed', scrub(e.message))
        await inTx(() => UPDATE(Reviews, ID).with({ status: 'failed', progress: 100, phase: 'Failed', error: scrub(e.message).slice(0, 1000), finishedAt: new Date().toISOString() })).catch(() => {})
      }
    }

    on('deleteReview', async (req) => {
      await DELETE.from(Findings).where({ review_ID: req.data.ID })
      await DELETE.from(Reviews).where({ ID: req.data.ID })
      return true
    })

    on('setFinding', async (req) => {
      const { ID, state, note } = req.data
      if (!['open', 'accepted', 'dismissed'].includes(state)) throw new InputError('The state is open, accepted or dismissed')
      const f = await SELECT.one.from(Findings).where({ ID })
      if (!f) return req.reject(404, 'This finding does not exist (any more)')
      await UPDATE(Findings, ID).with({ state, note: note === undefined ? f.note : String(note ?? '').slice(0, 1000) || null, decidedBy: actor(req), decidedAt: new Date().toISOString() })
      // the counts and the gate follow the decisions
      const all = await SELECT.from(Findings).columns('severity', 'state').where({ review_ID: f.review_ID })
      const counts = countFindings(all)
      const r = await SELECT.one.from(Reviews).columns('project_ID').where({ ID: f.review_ID })
      const c = await connectionOf(r.project_ID)
      await UPDATE(Reviews, f.review_ID).with({ counts: json(counts), gate: gateOf(counts, settingsOf(c).gate) })
      return json({ finding: await SELECT.one.from(Findings).where({ ID }), counts, gate: gateOf(counts, settingsOf(c).gate) })
    })

    // ------------------------------------------------------------------ rules and guidelines

    const cleanRuleInput = (d, partial = false) => {
      const out = {}
      const text = (k, n) => {
        if (d[k] !== undefined) out[k] = d[k] === null ? null : String(d[k]).trim().slice(0, n)
      }
      text('code', 20)
      text('title', 300)
      text('description', 4000)
      text('appliesTo', 500)
      text('check', 1000)
      text('checkFlags', 10)
      text('source', 500)
      if (out.code !== undefined) {
        out.code = out.code.toUpperCase().replace(/\s+/g, '-')
        if (!/^[A-Z0-9][A-Z0-9_.-]{0,19}$/.test(out.code)) throw new InputError('The code is letters, digits and "-", e.g. SEC-001')
      }
      if (d.severity !== undefined) {
        if (!SEVERITY_IDS.includes(d.severity)) throw new InputError(`Severity is one of ${SEVERITY_IDS.join(', ')}`)
        out.severity = d.severity
      }
      if (d.category !== undefined) out.category = CATEGORY_IDS.includes(d.category) ? d.category : 'general'
      if (d.enabled !== undefined) out.enabled = !!d.enabled
      if (d.examples !== undefined) out.examples = d.examples ? json({ bad: String(d.examples.bad ?? '').slice(0, 2000), good: String(d.examples.good ?? '').slice(0, 2000) }) : null
      const problem = checkProblem(out.check, out.checkFlags)
      if (problem) throw new InputError(problem)
      if (!partial && !out.title) throw new InputError('Give the rule a title')
      return out
    }

    const codeTaken = async (code, projectID, exceptID) => {
      const hit = await SELECT.one.from(Rules).columns('ID').where({ code, project_ID: projectID ?? null })
      return hit && hit.ID !== exceptID
    }

    const nextCode = async (prefix, projectID) => {
      const rows = await SELECT.from(Rules).columns('code').where({ project_ID: projectID })
      const used = new Set(rows.map((r) => r.code))
      let n = 1
      while (used.has(`${prefix}-${String(n).padStart(3, '0')}`)) n++
      return `${prefix}-${String(n).padStart(3, '0')}`
    }

    on('saveRule', async (req) => {
      const data = parse(req.data.data, null)
      if (!data) throw new InputError('The rule is not valid JSON')
      if (req.data.ID) {
        const cur = await SELECT.one.from(Rules).where({ ID: req.data.ID })
        if (!cur) return req.reject(404, 'This rule does not exist (any more)')
        const patch = cleanRuleInput(data, true)
        if (patch.code && patch.code !== cur.code && (await codeTaken(patch.code, cur.project_ID, cur.ID))) throw new InputError(`There is already a rule ${patch.code}`)
        if (patch.title === '') throw new InputError('Give the rule a title')
        await UPDATE(Rules, cur.ID).with(patch)
        return json(await SELECT.one.from(Rules).where({ ID: cur.ID }))
      }
      const projectID = (await needProject(req)).ID
      const row = cleanRuleInput(data)
      if (!row.code) row.code = await nextCode('GL', projectID)
      if (await codeTaken(row.code, projectID)) throw new InputError(`There is already a rule ${row.code}`)
      const ID = cds.utils.uuid()
      await INSERT.into(Rules).entries({ ID, project_ID: projectID, origin: 'manual', enabled: true, ...row })
      return json(await SELECT.one.from(Rules).where({ ID }))
    })

    on('deleteRule', async (req) => {
      await DELETE.from(Rules).where({ ID: req.data.ID })
      return true
    })

    on('setRulesEnabled', async (req) => {
      const ids = parse(req.data.IDs, [])
      if (!Array.isArray(ids) || !ids.length) return 0
      await UPDATE(Rules).set({ enabled: !!req.data.enabled }).where({ ID: { in: ids.slice(0, 1000) } })
      return ids.length
    })

    on('addPack', async (req) => {
      const pack = packById(req.data.pack)
      if (!pack) throw new InputError('Unknown rule pack')
      const projectID = (await needProject(req)).ID
      const existing = await SELECT.from(Rules).columns('code').where({ project_ID: projectID })
      const have = new Set(existing.map((r) => r.code))
      const rows = pack.rules
        .filter((r) => !have.has(r.code))
        .map((r) => ({
          ID: cds.utils.uuid(),
          project_ID: projectID,
          code: r.code,
          title: r.title,
          description: r.description,
          severity: r.severity,
          category: r.category,
          appliesTo: r.appliesTo ?? '',
          check: r.check ?? null,
          checkFlags: r.checkFlags ?? null,
          examples: r.examples ? json(r.examples) : null,
          source: `Rule pack: ${pack.label}`,
          enabled: true,
          origin: 'pack',
          pack: pack.id,
        }))
      if (rows.length) await INSERT.into(Rules).entries(rows)
      return json({ added: rows.length, skipped: pack.rules.length - rows.length })
    })

    on('uploadGuideline', async (req) => {
      const projectID = (await needProject(req)).ID
      const name = String(req.data.name ?? '').trim().slice(0, 300) || 'Guideline'
      const { text, kind, warning } = extractText(name, req.data.content, { isText: !!req.data.isText })
      const sections = splitSections(text)
      const ID = cds.utils.uuid()
      await INSERT.into(Guidelines).entries({ ID, project_ID: projectID, name, kind, size: text.length, text, sections: sections.length, warning })

      // propose rules: with the AI when one is chosen, else from the wording
      const providerId = req.data.provider || 'rules'
      const provider = getProvider(providerId)
      let proposals
      let usedAi = false
      let aiError = null
      if (provider && providerId !== 'rules' && provider.isConfigured()) {
        try {
          const res = await proposeRules({ complete: (r) => provider.complete(r), text, docName: name, model: req.data.model || provider.defaultModel() || undefined })
          proposals = res.rules
          usedAi = true
        } catch (e) {
          aiError = scrub(e.message)
        }
      }
      if (!proposals) proposals = draftRulesWithoutAi(text, { docName: name })
      const taken = await SELECT.from(Rules).columns('code').where({ project_ID: projectID })
      dedupeCodes(proposals, new Set(taken.map((r) => r.code)))
      return json({ guideline: { ID, name, kind, size: text.length, sections: sections.length, warning }, proposals, usedAi, aiError })
    })

    on('saveRules', async (req) => {
      const projectID = (await needProject(req)).ID
      const list = parse(req.data.rules, null)
      if (!Array.isArray(list)) throw new InputError('The rules are not a valid JSON list')
      const taken = await SELECT.from(Rules).columns('code').where({ project_ID: projectID })
      const rows = []
      for (const d of list.slice(0, 500)) {
        const row = cleanRuleInput(d)
        rows.push({ ID: cds.utils.uuid(), project_ID: projectID, guideline_ID: req.data.guidelineID || null, origin: d.origin === 'ai' ? 'ai' : 'import', enabled: true, category: 'general', severity: 'major', ...row, code: row.code || 'GL-001' })
      }
      dedupeCodes(rows, new Set(taken.map((r) => r.code)))
      if (rows.length) await INSERT.into(Rules).entries(rows)
      return json({ added: rows.length })
    })

    /** The guidelines and rules of another project (of the same client, say) into this one; codes it has are left out. */
    on('copyRules', async (req) => {
      const target = await needProject(req)
      const source = await project(req, req.data.fromProjectID)
      if (source.ID === target.ID) throw new InputError('Choose another project to copy from')
      const [docs, rules, mine] = await Promise.all([
        SELECT.from(Guidelines).where({ project_ID: source.ID }),
        SELECT.from(Rules).where({ project_ID: source.ID }),
        SELECT.from(Rules).columns('code').where({ project_ID: target.ID }),
      ])
      const have = new Set(mine.map((r) => r.code))
      const fresh = rules.filter((r) => !have.has(r.code))
      // only the guidelines the copied rules come from (and those without rules): a document is not copied twice
      const docIDs = new Map()
      const haveDocs = new Set((await SELECT.from(Guidelines).columns('name').where({ project_ID: target.ID })).map((d) => d.name))
      for (const d of docs) {
        if (haveDocs.has(d.name)) continue
        const ID = cds.utils.uuid()
        docIDs.set(d.ID, ID)
        await INSERT.into(Guidelines).entries({ ...d, ID, project_ID: target.ID, createdAt: undefined, modifiedAt: undefined, createdBy: undefined, modifiedBy: undefined })
      }
      if (fresh.length)
        await INSERT.into(Rules).entries(
          fresh.map((r) => ({ ...r, ID: cds.utils.uuid(), project_ID: target.ID, guideline_ID: r.guideline_ID ? (docIDs.get(r.guideline_ID) ?? null) : null, createdAt: undefined, modifiedAt: undefined, createdBy: undefined, modifiedBy: undefined })),
        )
      return json({ added: fresh.length, skipped: rules.length - fresh.length, guidelines: docIDs.size, from: source.name })
    })

    on('deleteGuideline', async (req) => {
      await UPDATE(Rules).set({ guideline_ID: null }).where({ guideline_ID: req.data.ID })
      await DELETE.from(Guidelines).where({ ID: req.data.ID })
      return true
    })

    // everything here is written by the actions above
    for (const event of ['CREATE', 'UPDATE', 'DELETE']) this.before(event, '*', (req) => req.reject(405, 'Use the actions of the QuickReview service'))

    return super.init()
  }
}
