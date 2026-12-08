// Azure DevOps (Services and Server) through the Git REST API, version 7.1. It writes only when the user
// pushes (a commit on a branch, a new branch, a pull request). Azure DevOps lists the changed
// files of a diff but gives no patches, so both versions of each file are fetched and the patch is made here.
import { createHttp, firstLine, GitError, mapLimit } from './http.js'
import { makePatch } from '../diff.js'

const API = 'api-version=7.1'
const MAX_FILES = 500
const MAX_FILE_CHARS = 400_000
const PARALLEL = 6

const shortRef = (ref) => String(ref ?? '').replace(/^refs\/heads\//, '')

const commitOf = (c, webUrl) => ({
  sha: c.commitId,
  short: String(c.commitId).slice(0, 7),
  message: firstLine(c.comment),
  author: c.author?.name ?? '',
  email: c.author?.email ?? '',
  date: c.author?.date ?? c.committer?.date ?? null,
  url: webUrl ? `${webUrl}/commit/${c.commitId}` : null,
})

/**
 * @param {{apiBase:string, space:string, repo:string, webUrl?:string}} repo
 * @param {string} [token] a personal access token; none: a repository of a public Azure DevOps project
 * @param {{fetch?:Function, filter?:(path:string)=>boolean}} [options]
 */
export function createAzure(repo, token, { fetch } = {}) {
  const http = createHttp({
    provider: 'azure',
    fetch,
    manualRedirect: true,
    anonymous: !token,
    headers: { ...(token ? { authorization: 'Basic ' + Buffer.from(':' + token).toString('base64') } : {}), 'user-agent': 'QuickReview' },
  })
  const base = `${repo.apiBase}/${encodeURIComponent(repo.space)}/_apis/git/repositories/${encodeURIComponent(repo.repo)}`
  const get = async (path, query = '') => (await http.json(`${base}${path}?${query ? query + '&' : ''}${API}`)).data
  const post = async (path, body) => (await http.json(`${base}${path}?${API}`, { method: 'POST', body })).data
  const webUrl = repo.webUrl ?? null
  const NONE = '0'.repeat(40)

  /** Creates (from NONE) or removes (to NONE) a branch. */
  async function moveRef(name, from, to) {
    const r = await post('/refs', [{ name: `refs/heads/${name}`, oldObjectId: from, newObjectId: to }])
    const hit = r.value?.[0]
    if (hit && hit.success === false) {
      if (/exist|stale/i.test(`${hit.updateStatus} ${hit.customMessage ?? ''}`)) throw new GitError('A branch with this name exists already: choose another name.', 409)
      throw new GitError(`Azure DevOps did not create the branch: ${hit.customMessage || hit.updateStatus || 'refused'}. The token needs the scope "Code (Read & write)".`, 409)
    }
  }

  /** The text of a file at a commit; null when it does not exist there, or is binary or too large. */
  async function content(path, commit) {
    if (!path || !commit) return { text: '' }
    try {
      const item = await get(
        '/items',
        `path=${encodeURIComponent(path)}&versionDescriptor.version=${encodeURIComponent(commit)}&versionDescriptor.versionType=commit&includeContent=true&$format=json`,
      )
      if (item?.contentMetadata?.isBinary) return { binary: true }
      const text = String(item?.content ?? '')
      if (text.length > MAX_FILE_CHARS) return { tooLarge: true }
      return { text }
    } catch (e) {
      if (e.status === 404) return { text: '' }
      throw e
    }
  }

  /** The changed files between two commits, with their patches. */
  async function filesBetween(from, to, { common = false, filter } = {}) {
    const changes = []
    let commonCommit = from
    for (let skip = 0; changes.length < MAX_FILES; skip += 500) {
      const page = await get(
        '/diffs/commits',
        `baseVersion=${encodeURIComponent(from)}&baseVersionType=commit&targetVersion=${encodeURIComponent(to)}&targetVersionType=commit&diffCommonCommit=${common}&$top=500&$skip=${skip}`,
      )
      if (common && page.commonCommit) commonCommit = page.commonCommit
      changes.push(...(page.changes ?? []))
      if (page.allChangesIncluded !== false || !(page.changes ?? []).length) break
    }
    const blobs = changes.filter((c) => c.item && !c.item.isFolder && c.item.gitObjectType !== 'tree').slice(0, MAX_FILES)
    return mapLimit(blobs, PARALLEL, async (c) => {
      const type = String(c.changeType ?? 'edit')
      const path = c.item.path.replace(/^\//, '')
      const oldPath = c.sourceServerItem ? c.sourceServerItem.replace(/^\//, '') : null
      const status = type.includes('delete') ? 'removed' : type.includes('add') ? 'added' : type.includes('rename') && !type.includes('edit') ? 'renamed' : 'modified'
      const file = { path, oldPath: oldPath !== path ? oldPath : null, status, patch: '', additions: 0, deletions: 0, binary: false, tooLarge: false }
      if (status === 'removed' || (filter && !filter(path))) return file
      const [before, after] = await Promise.all([status === 'added' ? { text: '' } : content('/' + (oldPath ?? path), commonCommit), content('/' + path, to)])
      if (before.binary || after.binary) return { ...file, binary: true }
      if (before.tooLarge || after.tooLarge) return { ...file, tooLarge: true }
      file.patch = makePatch(path, before.text, after.text)
      for (const line of file.patch.split('\n')) {
        if (line.startsWith('+')) file.additions++
        else if (line.startsWith('-')) file.deletions++
      }
      return file
    })
  }

  return {
    provider: 'azure',

    async test() {
      const r = await get('')
      return { name: `${r.project?.name ?? repo.space}/${r.name}`, defaultBranch: shortRef(r.defaultBranch), private: r.project?.visibility ? r.project.visibility !== 'public' : !!token, url: r.webUrl }
    },

    /** The commit a branch points to. */
    async headSha(branch) {
      const r = await get('/refs', `filter=${encodeURIComponent('heads/' + branch)}`)
      const hit = (r.value ?? []).find((b) => shortRef(b.name) === branch)
      if (!hit) throw new GitError(`Azure DevOps has no branch "${branch}" in this repository.`, 404)
      return hit.objectId
    },

    /** The files of a commit as a zip (no top folder). */
    async archive(ref) {
      const q = `path=%2F&recursionLevel=Full&versionDescriptor.version=${encodeURIComponent(ref)}&versionDescriptor.versionType=commit&$format=zip&download=true&${API}`
      return { zip: await http.bytes(`${base}/items?${q}`), topFolder: false }
    },

    /** The files of a commit: path → { id } (id: the Git blob). folder: only that folder ('' for all). */
    async tree(ref, folder = '') {
      const scope = '/' + folder.split('/').filter(Boolean).join('/')
      let r
      try {
        r = await get('/items', `scopePath=${encodeURIComponent(scope)}&recursionLevel=Full&versionDescriptor.version=${encodeURIComponent(ref)}&versionDescriptor.versionType=commit`)
      } catch (e) {
        if (e.status === 404 && scope !== '/') return new Map()
        throw e
      }
      return new Map((r.value ?? []).filter((i) => !i.isFolder && i.gitObjectType === 'blob').map((i) => [i.path.replace(/^\//, ''), { id: i.objectId }]))
    },

    /** The bytes of a file of a tree. */
    async blob(id) {
      return http.bytes(`${base}/blobs/${encodeURIComponent(id)}?$format=octetstream&${API}`, { accept: 'application/octet-stream' })
    },

    createBranch: (name, sha) => moveRef(name, NONE, sha),

    /** One commit on top of `parent` (see github.js). */
    async commit({ branch, parent, create = false, message, changes }) {
      if (create) await moveRef(branch, NONE, parent)
      let r
      try {
        r = await post('/pushes', {
          refUpdates: [{ name: `refs/heads/${branch}`, oldObjectId: parent }],
          commits: [
            {
              comment: message,
              changes: changes.map((c) => ({
                changeType: c.action,
                item: { path: '/' + c.path },
                ...(c.action === 'delete' ? {} : { newContent: { content: c.bytes.toString('base64'), contentType: 'base64encoded' } }),
              })),
            },
          ],
        })
      } catch (e) {
        // no empty branch is left behind
        if (create) await moveRef(branch, parent, NONE).catch(() => {})
        throw e
      }
      const sha = r.commits?.[0]?.commitId ?? r.refUpdates?.[0]?.newObjectId
      return { sha, url: webUrl ? `${webUrl}/commit/${sha}` : null }
    },

    async createPull({ source, target, title, body }) {
      const p = await post('/pullrequests', { sourceRefName: `refs/heads/${source}`, targetRefName: `refs/heads/${target}`, title, description: String(body || '').slice(0, 4000) })
      return { number: p.pullRequestId, url: webUrl ? `${webUrl}/pullrequest/${p.pullRequestId}` : null }
    },

    async branches() {
      const r = await get('/refs', 'filter=heads/&$top=300')
      return (r.value ?? []).map((b) => ({ name: shortRef(b.name), sha: b.objectId }))
    },

    async pulls({ state = 'active' } = {}) {
      const r = await get('/pullrequests', `searchCriteria.status=${state === 'open' ? 'active' : state}&$top=50`)
      return (r.value ?? []).map((p) => ({
        number: p.pullRequestId,
        title: p.title,
        author: p.createdBy?.displayName ?? '',
        source: shortRef(p.sourceRefName),
        target: shortRef(p.targetRefName),
        updatedAt: p.creationDate,
        draft: !!p.isDraft,
        state: p.status,
        url: webUrl ? `${webUrl}/pullrequest/${p.pullRequestId}` : null,
      }))
    },

    async commits({ branch, top = 40 } = {}) {
      const q = [`searchCriteria.$top=${Math.min(top, 100)}`]
      if (branch) q.push(`searchCriteria.itemVersion.version=${encodeURIComponent(branch)}`, 'searchCriteria.itemVersion.versionType=branch')
      const r = await get('/commits', q.join('&'))
      return (r.value ?? []).map((c) => commitOf(c, webUrl))
    },

    async change(what, { filter } = {}) {
      if (what.kind === 'pr') {
        const n = Number(what.number)
        if (!Number.isInteger(n) || n < 1) throw new GitError('Enter the number of the pull request', 400)
        const [pr, commits] = await Promise.all([get(`/pullrequests/${n}`), get(`/pullrequests/${n}/commits`, '$top=250')])
        const source = pr.lastMergeSourceCommit?.commitId
        const target = pr.lastMergeTargetCommit?.commitId
        if (!source || !target) throw new GitError('Azure DevOps has not prepared this pull request yet. Try again in a moment.', 409)
        const list = (commits.value ?? []).map((c) => commitOf(c, webUrl))
        return {
          title: pr.title,
          url: webUrl ? `${webUrl}/pullrequest/${n}` : null,
          branch: shortRef(pr.sourceRefName),
          baseRef: shortRef(pr.targetRefName),
          headRef: source,
          author: pr.createdBy?.displayName ?? list[0]?.author ?? '',
          authorEmail: pr.createdBy?.uniqueName ?? list[0]?.email ?? '',
          description: String(pr.description ?? '').slice(0, 4000),
          commits: list.reverse(),
          files: await filesBetween(target, source, { common: true, filter }),
        }
      }
      if (what.kind === 'commit') {
        const sha = String(what.sha ?? '').trim()
        if (!sha) throw new GitError('Enter the commit', 400)
        const c = await get(`/commits/${encodeURIComponent(sha)}`)
        const parent = c.parents?.[0]
        if (!parent) throw new GitError('This is the first commit of the repository: review it as a range instead', 400)
        return {
          title: firstLine(c.comment),
          url: webUrl ? `${webUrl}/commit/${c.commitId}` : null,
          branch: null,
          baseRef: parent,
          headRef: c.commitId,
          author: c.author?.name ?? '',
          authorEmail: c.author?.email ?? '',
          description: String(c.comment ?? '').slice(0, 4000),
          commits: [commitOf(c, webUrl)],
          files: await filesBetween(parent, c.commitId, { filter }),
        }
      }
      if (what.kind === 'range') {
        const from = String(what.base ?? '').trim()
        const to = String(what.head ?? '').trim()
        if (!from || !to) throw new GitError('Enter the first and the last commit of the range', 400)
        // branch names are allowed too: turn both ends into commits
        const resolve = async (ref) => {
          if (/^[0-9a-f]{7,40}$/i.test(ref)) return (await get(`/commits/${ref}`)).commitId
          const r = await get('/refs', `filter=heads/${encodeURIComponent(ref)}`)
          const hit = (r.value ?? []).find((b) => shortRef(b.name) === ref)
          if (!hit) throw new GitError(`No commit or branch "${ref}" in this repository`, 404)
          return hit.objectId
        }
        const [a, b] = await Promise.all([resolve(from), resolve(to)])
        const r = await get(
          '/commits',
          `searchCriteria.itemVersion.version=${b}&searchCriteria.itemVersion.versionType=commit&searchCriteria.compareVersion.version=${a}&searchCriteria.compareVersion.versionType=commit&searchCriteria.$top=250`,
        )
        const commits = (r.value ?? []).map((c) => commitOf(c, webUrl)).reverse()
        const last = commits.at(-1)
        return {
          title: `${from.slice(0, 12)} … ${to.slice(0, 12)} (${commits.length} commit${commits.length === 1 ? '' : 's'})`,
          url: webUrl ? `${webUrl}/branchCompare?baseVersion=GC${a}&targetVersion=GC${b}` : null,
          branch: null,
          baseRef: a,
          headRef: b,
          author: last?.author ?? '',
          authorEmail: last?.email ?? '',
          description: commits.map((c) => `- ${c.message}`).join('\n').slice(0, 4000),
          commits,
          files: await filesBetween(a, b, { filter }),
        }
      }
      throw new GitError(`Unknown kind of review: ${what.kind}`, 400)
    },
  }
}
