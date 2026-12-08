// A project and its Git repository, both ways (handlers of ReviewService):
//   syncFiles, switchBranch : the files of a branch come into the project; changes made here are kept
//   pushChanges             : the changes made here become one commit, on the project's branch or on a new one
//   createBranch, createPullRequest, gitStatus, gitJob
// Pulling and pushing run in the background: they take a while, and no database connection may be held meanwhile (SQLite
// has one). One of them at a time per project. gitJob tells the app how it went; the state of the last pull is also kept
// on the connection. What differs from Git is worked out in git-changes.js.
import cds from '@sap/cds'
import { scrub } from '../llm/secrets.js'
import { filesFromZip } from './repo-files.js'
import { blobId, branchProblem, candidates, changesAgainst, encodeLike, NotUtf8Error } from './git-changes.js'

const { SELECT, UPDATE } = cds.ql
const LOG = cds.log('git')
const json = (v) => JSON.stringify(v)
const CONFLICT_MODES = ['stop', 'mine', 'git']

/** The same files were changed here and in Git. */
class ConflictError extends Error {
  constructor(paths, branch) {
    super(
      `${paths.length} file${paths.length === 1 ? ' was' : 's were'} changed here and in Git (${branch}): ${paths.slice(0, 5).join(', ')}${paths.length > 5 ? ' …' : ''}. Choose on the Files page whether to keep yours or take the ones from Git.`,
    )
    this.conflicts = paths
  }
}

export function registerGitSync({ on, inTx, needConnection, connectionOf, gitFor, publicConnection, InputError }) {
  const { Connections } = cds.entities('review')
  const { Sources } = cds.entities('tourd')

  // the pull or push of each project: running, or how the last one ended ("running" in the database after a restart does not block)
  const JOBS = (globalThis[Symbol.for('quickdev.git.jobs')] ??= new Map())
  const running = (pid) => JOBS.get(pid)?.status === 'running'
  const branchOf = (c) => c.branch || c.defaultBranch || null
  const asUser = (req) => ({ user: req.user, tenant: req.tenant, locale: req.locale })

  // file lists of commits never change: the last few are kept
  const TREES = new Map()
  const treeOf = async (git, c, sha) => {
    const key = [c.ID, c.url, c.folder ?? '', sha].join('|')
    if (!TREES.has(key)) {
      TREES.set(key, await git.tree(sha, c.folder ?? ''))
      if (TREES.size > 12) TREES.delete(TREES.keys().next().value)
    }
    return TREES.get(key)
  }

  /** The trees to compare with: base is null when the files never came from Git (or that commit is gone). */
  const treesOf = async (git, c, headSha) => {
    const head = await treeOf(git, c, headSha)
    if (!c.syncedSha) return { base: null, head }
    if (c.syncedSha === headSha) return { base: head, head }
    try {
      return { base: await treeOf(git, c, c.syncedSha), head }
    } catch (e) {
      if (e.status === 404 || e.status === 400) return { base: null, head }
      throw e
    }
  }

  /** The files that may differ from Git, with their content. */
  const localRows = async (c) => {
    const rows = await SELECT.from(Sources).columns('ID', 'path', 'hash', 'baseHash', 'deleted', 'modifiedAt').where({ project_ID: c.project_ID })
    const ids = candidates(rows, c.syncedSha ? c.syncedAt : null).map((r) => r.ID)
    const out = []
    for (let i = 0; i < ids.length; i += 200)
      out.push(...(await SELECT.from(Sources).columns('ID', 'path', 'content', 'base', 'binary', 'hash', 'baseHash', 'deleted').where({ ID: { in: ids.slice(i, i + 200) } })))
    return out
  }
  const localChanges = async (c, trees) => changesAgainst(await localRows(c), { ...trees, folder: c.folder ?? '' })

  // ------------------------------------------------------------------ jobs

  /** Starts a job once this request has ended (and given its database connection back). */
  const start = async (req, c, kind, text, work) => {
    if (running(c.project_ID)) throw new InputError('This project is being pulled or pushed right now. Wait until that has ended.')
    const job = { kind, status: 'running', text, startedAt: new Date().toISOString(), conflicts: [], result: null }
    JOBS.set(c.project_ID, job)
    const user = asUser(req)
    req.on('failed', () => JOBS.delete(c.project_ID))
    req.on('succeeded', () =>
      setImmediate(async () => {
        try {
          const done = await work({ user, job })
          Object.assign(job, { status: 'ok', ...done })
        } catch (e) {
          LOG.warn(`${kind} failed:`, e.message)
          const message = scrub(e.message).slice(0, 1000)
          if (kind !== 'push') await save(c, { syncStatus: 'failed', syncText: message })
          Object.assign(job, { status: 'failed', text: message, conflicts: e.conflicts ?? [] })
        }
      }),
    )
    return job
  }
  const save = (c, data) => inTx(() => UPDATE(Connections, c.ID).with(data)).catch((e) => LOG.warn('Git state not saved', e.message))

  /**
   * The files of a branch replace the project's files; what was changed here is put back on top of them.
   * keep false: the changes made here are dropped. conflicts (both sides changed a file): stop | mine | git.
   */
  const pull = async (c, { user, job }, { branch: wanted, keep = true, conflicts: mode = 'stop' } = {}) => {
    const git = gitFor(c)
    const branch = wanted || branchOf(c) || (await git.test()).defaultBranch
    const say = (text) => {
      job.text = text
      return save(c, { syncText: text })
    }
    const sha = await git.headSha(branch)
    let trees = null
    const toKeep = async () => {
      if (!keep) return []
      const changes = await localChanges(c, trees)
      const both = changes.filter((x) => x.conflict)
      if (both.length && mode === 'stop') throw new ConflictError(both.map((x) => x.path), branch)
      return changes.filter((x) => !x.conflict || mode === 'mine')
    }
    // nothing changed here: the file lists are not needed
    if (keep && (await inTx(() => localRows(c))).length) {
      trees = await treesOf(git, c, sha)
      await inTx(toKeep) // a conflict shows before the download
    }
    await say(`Downloading ${branch} at ${sha.slice(0, 7)}`)
    const { zip, topFolder } = await git.archive(sha)
    const { files, ignored, tooLarge, folderFound } = filesFromZip(zip, { topFolder, folder: c.folder })
    if (!folderFound) throw new InputError(`There is no folder "${c.folder}" in ${branch}. Correct the folder in the settings.`)
    if (!files.length) throw new InputError(`${branch} has no files QuickDev can use${c.folder ? ` in ${c.folder}` : ''}`)
    if (keep && !trees && (await inTx(() => localRows(c))).length) trees = await treesOf(git, c, sha) // edited during the download
    await say(`Importing ${files.length} files`)
    // as the user who asked, through TourService: the same checks as an upload. The changes are read again here, so what
    // was edited during the download is kept as well
    const { result, kept } = await cds.tx(user, async () => {
      const tour = await cds.connect.to('TourService')
      const mine = trees ? await toKeep() : []
      const r = await tour.send('importSources', { projectID: c.project_ID, files, replace: true })
      if (mine.length) await tour.send('gitRestore', { projectID: c.project_ID, files: mine.map((x) => ({ path: x.path, deleted: x.status === 'deleted', content: x.row.content, binary: !!x.row.binary })) })
      return { result: r, kept: mine.length }
    })
    const left = (result?.skipped ?? []).filter((x) => !x.expected).length + tooLarge.length
    const imported = result?.imported ?? files.length
    const text = `${imported} files from ${branch}${kept ? `, ${kept} change${kept === 1 ? '' : 's'} made here kept` : ''}${ignored ? `, ${ignored} left out (build output, dependencies, secrets)` : ''}${left ? `, ${left} too large` : ''}`.slice(0, 1000)
    const state = { syncStatus: 'ok', syncText: text, syncedAt: new Date().toISOString(), syncedSha: sha, syncFiles: imported, ...(wanted ? { branch: wanted === c.defaultBranch ? null : wanted } : {}) }
    await save(c, state)
    return { text, result: { branch, sha, files: imported, kept } }
  }

  /** The chosen changes as one commit. */
  const push = async (c, { user, job }, { message, paths, newBranch, pullRequest }) => {
    const git = gitFor(c)
    const current = branchOf(c)
    const headSha = await git.headSha(current)
    // a new branch starts at the commit the files are from, so it can never be in conflict with what others pushed
    const parent = newBranch ? c.syncedSha : headSha
    const trees = newBranch ? await treesOf(git, c, c.syncedSha) : await treesOf(git, c, headSha)
    const all = await inTx(() => localChanges(c, trees))
    const wanted = paths ? new Set(paths) : null
    const chosen = all.filter((x) => !wanted || wanted.has(x.path))
    if (!chosen.length) throw new InputError('There is nothing to push: Git has these files already.')
    const both = chosen.filter((x) => x.conflict)
    if (both.length) throw Object.assign(new InputError(`${both.length === 1 ? 'This file was' : 'These files were'} also changed in Git (${current}) since the last pull: ${both.slice(0, 5).map((x) => x.path).join(', ')}. Pull first, or push to a new branch.`), { conflicts: both.map((x) => x.path) })

    job.text = `Committing ${chosen.length} file${chosen.length === 1 ? '' : 's'} to ${newBranch || current}`
    const changes = []
    for (const x of chosen) {
      const there = trees.head.get(x.repoPath)
      if (x.status === 'deleted') {
        changes.push({ path: x.repoPath, action: 'delete', mode: there?.mode })
        continue
      }
      let bytes
      try {
        bytes = encodeLike(x.row.content ?? '', !!x.row.binary, there && !x.row.binary ? await git.blob(there.id) : null)
      } catch (e) {
        if (e instanceof NotUtf8Error) throw new InputError(`${x.path} is not stored as UTF-8 in Git, so writing it back would damage its special characters. Leave it out and change it in your editor.`)
        throw e
      }
      if (there && blobId(bytes) === there.id) continue // only line ends differ
      changes.push({ path: x.repoPath, action: there ? 'edit' : 'add', bytes, mode: there?.mode })
    }
    if (!changes.length) throw new InputError('There is nothing to push: Git has these files already.')
    const commit = await git.commit({ branch: newBranch || current, parent, create: !!newBranch, message, changes })
    const result = { branch: newBranch || current, sha: commit.sha, url: commit.url, files: changes.length, pull: null, notes: [] }

    // from here on the commit is in Git: whatever fails is a note, not a failed push
    const moved = !newBranch && headSha !== c.syncedSha
    const text = `${changes.length} file${changes.length === 1 ? '' : 's'} pushed to ${result.branch} (${commit.sha.slice(0, 7)})`
    const data = moved ? {} : { syncedSha: commit.sha, syncStatus: 'ok', syncText: text, ...(newBranch ? { branch: newBranch } : {}) }
    if (!moved) await inTx(() => UPDATE(Connections, c.ID).with(data))
    try {
      await cds.tx(user, async () => {
        const tour = await cds.connect.to('TourService')
        await tour.send('gitPushed', { projectID: c.project_ID, files: chosen.map((x) => ({ path: x.path, hash: x.row.hash, deleted: x.status === 'deleted' })) })
      })
    } catch (e) {
      result.notes.push(`The list of changes was not updated: ${scrub(e.message)}`)
    }
    // others pushed since the last pull: get their changes too, so the project is at the new commit
    if (moved) {
      job.text = 'Getting the newer files from Git'
      try {
        await pull({ ...c }, { user, job })
      } catch (e) {
        result.notes.push(`The newer files of ${current} were not pulled: ${scrub(e.message)}`)
        await save(c, { syncStatus: 'failed', syncText: scrub(e.message).slice(0, 1000) })
      }
    }
    if (pullRequest) {
      job.text = 'Creating the pull request'
      try {
        result.pull = { ...(await git.createPull({ source: result.branch, ...pullRequest })), target: pullRequest.target }
      } catch (e) {
        result.notes.push(`The pull request was not created: ${scrub(e.message)}`)
      }
    }
    return { text, result }
  }

  // ------------------------------------------------------------------ actions

  const needWrite = async (req) => {
    const c = await needConnection(req, req.data.projectID)
    if (!c.tokenEnc) throw new InputError('Without an access token QuickDev can only read this repository. Choose "Private" in Settings and enter a token that may write.')
    return c
  }
  const needPulled = (c) => {
    if (!c.syncedSha) throw new InputError('Pull the files from Git first: QuickDev then knows what is new. Changes made here are kept.')
  }
  const validBranch = (name) => {
    const n = String(name ?? '').trim()
    const problem = branchProblem(n)
    if (problem) throw new InputError(problem)
    return n
  }
  const modeOf = (v) => {
    const mode = v || 'stop'
    if (!CONFLICT_MODES.includes(mode)) throw new InputError('conflicts is stop, mine or git')
    return mode
  }

  on('syncFiles', async (req) => {
    const c = await needConnection(req, req.data.projectID)
    if (running(c.project_ID)) return json(publicConnection(c))
    const conflicts = modeOf(req.data.conflicts)
    const keep = req.data.keep !== false
    const text = `Downloading ${branchOf(c) ?? 'the default branch'}`
    await UPDATE(Connections, c.ID).with({ syncStatus: 'running', syncText: text })
    await start(req, c, 'pull', text, (ctx) => pull(c, ctx, { keep, conflicts }))
    return json(publicConnection({ ...c, syncStatus: 'running', syncText: text }))
  })

  on('switchBranch', async (req) => {
    const c = await needConnection(req, req.data.projectID)
    const branch = validBranch(req.data.branch)
    const conflicts = modeOf(req.data.conflicts)
    const text = `Switching to ${branch}`
    const job = await start(req, c, 'switch', text, (ctx) => pull(c, ctx, { branch, keep: true, conflicts }))
    await UPDATE(Connections, c.ID).with({ syncStatus: 'running', syncText: text })
    return json(job)
  })

  on('createBranch', async (req) => {
    const c = await needWrite(req)
    needPulled(c)
    if (running(c.project_ID)) throw new InputError('This project is being pulled or pushed right now. Wait until that has ended.')
    const branch = validBranch(req.data.name)
    await gitFor(c).createBranch(branch, c.syncedSha)
    // the branch starts at the commit the files are from: they stay as they are
    await UPDATE(Connections, c.ID).with({ branch })
    return json(publicConnection(await connectionOf(c.project_ID)))
  })

  on('pushChanges', async (req) => {
    const c = await needWrite(req)
    needPulled(c)
    const message = String(req.data.message ?? '').trim().slice(0, 4000)
    if (!message) throw new InputError('Write a commit message')
    const newBranch = req.data.newBranch ? validBranch(req.data.newBranch) : null
    const paths = Array.isArray(req.data.paths) && req.data.paths.length ? req.data.paths.map(String) : null
    let pullRequest = null
    if (req.data.pullRequest) {
      const target = String(req.data.target || (newBranch ? branchOf(c) : c.defaultBranch) || '').trim()
      if (!target || target === (newBranch ? newBranch : branchOf(c))) throw new InputError('A pull request needs another branch as its target: push to a new branch')
      const [first, ...rest] = message.split('\n')
      pullRequest = { target, title: first.slice(0, 250), body: rest.join('\n').trim() }
    }
    return json(await start(req, c, 'push', `Comparing with ${branchOf(c)}`, (ctx) => push(c, ctx, { message, paths, newBranch, pullRequest })))
  })

  on('createPullRequest', async (req) => {
    const c = await needWrite(req)
    const source = branchOf(c)
    const target = String(req.data.target || c.defaultBranch || '').trim()
    const title = String(req.data.title ?? '').trim().slice(0, 250)
    if (!title) throw new InputError('Give the pull request a title')
    if (!target || source === target) throw new InputError(`The project is on ${source}: a pull request goes from another branch into ${target || 'it'}. Push to a new branch first.`)
    return json({ ...(await gitFor(c).createPull({ source, target, title, body: req.data.description ?? '' })), source, target })
  })

  on('gitJob', async (req) => json(JOBS.get(req.data.projectID) ?? null))

  on('gitStatus', async (req) => {
    const c = await needConnection(req, req.data.projectID)
    const out = {
      connection: publicConnection(c),
      branch: branchOf(c),
      defaultBranch: c.defaultBranch,
      canPush: !!c.tokenEnc,
      pulled: !!c.syncedSha,
      behind: false, // Git has newer commits
      changes: [],
      job: JOBS.get(c.project_ID) ?? null,
    }
    if (!c.syncedSha) return json(out)
    const git = gitFor(c)
    const headSha = await git.headSha(out.branch)
    out.behind = headSha !== c.syncedSha
    const rows = await localRows(c)
    if (rows.length)
      out.changes = changesAgainst(rows, { ...(await treesOf(git, c, headSha)), folder: c.folder ?? '' }).map((x) => ({ path: x.path, status: x.status, conflict: x.conflict }))
    return json(out)
  })
}
