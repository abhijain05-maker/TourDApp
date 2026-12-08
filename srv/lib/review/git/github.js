// GitHub (and GitHub Enterprise) through the REST API. Reads: repository, branches, pull requests, commits and the
// patches of a pull request, a commit or a range of commits. Writes (only when the user pushes): a commit on a branch, a
// new branch, a pull request. A branch is only ever moved forward (never forced).
import { createHttp, firstLine, GitError, mapLimit } from './http.js'

const MAX_PR_FILES = 3000

function fileOf(f) {
  const status = { added: 'added', removed: 'removed', modified: 'modified', renamed: 'renamed', copied: 'added', changed: 'modified' }[f.status] ?? 'modified'
  const changed = (f.additions ?? 0) + (f.deletions ?? 0)
  return {
    path: f.filename,
    oldPath: f.previous_filename ?? null,
    status,
    patch: f.patch ?? '',
    additions: f.additions ?? 0,
    deletions: f.deletions ?? 0,
    // GitHub leaves out the patch of binary files and of very large diffs
    binary: !f.patch && changed === 0 && status !== 'renamed',
    tooLarge: !f.patch && changed > 0,
  }
}

const commitOf = (c) => ({
  sha: c.sha,
  short: c.sha.slice(0, 7),
  message: firstLine(c.commit?.message),
  author: c.commit?.author?.name ?? c.author?.login ?? '',
  email: c.commit?.author?.email ?? '',
  date: c.commit?.author?.date ?? c.commit?.committer?.date ?? null,
  url: c.html_url ?? null,
})

/**
 * @param {{apiBase:string, owner:string, repo:string, webUrl?:string}} repo
 * @param {string} [token] none: a public repository
 * @param {{fetch?:Function}} [options]
 */
export function createGithub(repo, token, { fetch } = {}) {
  const http = createHttp({
    provider: 'github',
    fetch,
    anonymous: !token,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      'x-github-api-version': '2022-11-28',
      'user-agent': 'QuickReview',
    },
  })
  const base = `${repo.apiBase}/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`
  const get = async (path, accept = 'application/vnd.github+json') => (await http.json(base + path, { accept })).data

  const post = async (path, body, method = 'POST') => (await http.json(base + path, { accept: 'application/vnd.github+json', method, body })).data
  const refPath = (branch) => String(branch).split('/').map(encodeURIComponent).join('/')

  /** Every page of a list (GitHub pages with ?page=). */
  async function all(path, max) {
    const out = []
    for (let page = 1; out.length < max; page++) {
      const sep = path.includes('?') ? '&' : '?'
      const rows = await get(`${path}${sep}per_page=100&page=${page}`)
      out.push(...rows)
      if (rows.length < 100) break
    }
    return out.slice(0, max)
  }

  return {
    provider: 'github',

    async test() {
      const r = await get('')
      return { name: r.full_name, defaultBranch: r.default_branch, private: !!r.private, url: r.html_url }
    },

    /** The commit a branch points to (one cheap call: the answer is the bare SHA). */
    async headSha(branch) {
      const sha = await http.text(`${base}/commits/${encodeURIComponent(branch)}`, { accept: 'application/vnd.github.sha' })
      return String(sha).trim()
    },

    /** The files of a commit as a zip; GitHub puts them in one top folder ("owner-repo-sha/"). */
    async archive(ref) {
      return { zip: await http.bytes(`${base}/zipball/${encodeURIComponent(ref)}`, { accept: 'application/vnd.github+json' }), topFolder: true }
    },

    /** The files of a commit: path → { id, mode } (id: the Git blob). folder: only that folder ('' for all). */
    async tree(ref, folder = '') {
      const files = new Map()
      let at = ref
      const parts = folder.split('/').filter(Boolean)
      for (const part of parts) {
        const t = await get(`/git/trees/${encodeURIComponent(at)}`)
        const hit = (t.tree ?? []).find((e) => e.path === part && e.type === 'tree')
        if (!hit) return files
        at = hit.sha
      }
      const t = await get(`/git/trees/${encodeURIComponent(at)}?recursive=1`)
      if (t.truncated) throw new GitError('The repository is too large to compare as a whole. Choose the folder of the app in Settings (Folder in the repository).', 413)
      const prefix = parts.length ? parts.join('/') + '/' : ''
      for (const e of t.tree ?? []) if (e.type === 'blob') files.set(prefix + e.path, { id: e.sha, mode: e.mode })
      return files
    },

    /** The bytes of a file of a tree. */
    async blob(id) {
      const b = await get(`/git/blobs/${encodeURIComponent(id)}`)
      return Buffer.from(b.content ?? '', b.encoding === 'base64' ? 'base64' : 'utf8')
    },

    async createBranch(name, sha) {
      await post('/git/refs', { ref: `refs/heads/${name}`, sha })
    },

    /**
     * One commit on top of `parent`. create: the branch is new; otherwise it is moved forward from `parent`.
     * @param {{branch:string, parent:string, create?:boolean, message:string, changes:Array<{path:string, action:'add'|'edit'|'delete', bytes?:Buffer, mode?:string}>}} c
     */
    async commit({ branch, parent, create = false, message, changes }) {
      const baseTree = (await get(`/git/commits/${encodeURIComponent(parent)}`)).tree.sha
      const tree = await mapLimit(changes, 5, async (c) => {
        const entry = { path: c.path, mode: c.mode || '100644', type: 'blob' }
        if (c.action === 'delete') return { ...entry, sha: null }
        return { ...entry, sha: (await post('/git/blobs', { content: c.bytes.toString('base64'), encoding: 'base64' })).sha }
      })
      const t = await post('/git/trees', { base_tree: baseTree, tree })
      const c = await post('/git/commits', { message, tree: t.sha, parents: [parent] })
      if (create) await this.createBranch(branch, c.sha)
      else await post(`/git/refs/heads/${refPath(branch)}`, { sha: c.sha, force: false }, 'PATCH')
      return { sha: c.sha, url: repo.webUrl ? `${repo.webUrl}/commit/${c.sha}` : (c.html_url ?? null) }
    },

    async createPull({ source, target, title, body }) {
      const p = await post('/pulls', { head: source, base: target, title, body: body || '' })
      return { number: p.number, url: p.html_url ?? null }
    },

    async branches() {
      const rows = await all('/branches', 300)
      return rows.map((b) => ({ name: b.name, sha: b.commit?.sha ?? null }))
    },

    async pulls({ state = 'open' } = {}) {
      const rows = await get(`/pulls?state=${state}&sort=updated&direction=desc&per_page=50`)
      return rows.map((p) => ({
        number: p.number,
        title: p.title,
        author: p.user?.login ?? '',
        source: p.head?.ref ?? '',
        target: p.base?.ref ?? '',
        updatedAt: p.updated_at,
        draft: !!p.draft,
        state: p.state,
        url: p.html_url,
      }))
    },

    async commits({ branch, top = 40 } = {}) {
      const rows = await get(`/commits?per_page=${Math.min(top, 100)}${branch ? '&sha=' + encodeURIComponent(branch) : ''}`)
      return rows.map(commitOf)
    },

    /**
     * @param {{kind:'pr'|'commit'|'range', number?:number, sha?:string, base?:string, head?:string}} what
     */
    async change(what) {
      if (what.kind === 'pr') {
        const n = Number(what.number)
        if (!Number.isInteger(n) || n < 1) throw new GitError('Enter the number of the pull request', 400)
        const [pr, files, commits] = await Promise.all([get(`/pulls/${n}`), all(`/pulls/${n}/files`, MAX_PR_FILES), all(`/pulls/${n}/commits`, 250)])
        const first = commits[0]
        return {
          title: pr.title,
          url: pr.html_url,
          branch: pr.head?.ref ?? null,
          baseRef: pr.base?.ref ?? null,
          headRef: pr.head?.sha ?? null,
          author: pr.user?.login ?? first?.commit?.author?.name ?? '',
          authorEmail: first?.commit?.author?.email ?? '',
          description: String(pr.body ?? '').slice(0, 4000),
          commits: commits.map(commitOf),
          files: files.map(fileOf),
        }
      }
      if (what.kind === 'commit') {
        const sha = String(what.sha ?? '').trim()
        if (!sha) throw new GitError('Enter the commit', 400)
        const c = await get(`/commits/${encodeURIComponent(sha)}`)
        return {
          title: firstLine(c.commit?.message),
          url: c.html_url,
          branch: null,
          baseRef: c.parents?.[0]?.sha ?? null,
          headRef: c.sha,
          author: c.commit?.author?.name ?? c.author?.login ?? '',
          authorEmail: c.commit?.author?.email ?? '',
          description: String(c.commit?.message ?? '').slice(0, 4000),
          commits: [commitOf(c)],
          files: (c.files ?? []).map(fileOf),
        }
      }
      if (what.kind === 'range') {
        const from = String(what.base ?? '').trim()
        const to = String(what.head ?? '').trim()
        if (!from || !to) throw new GitError('Enter the first and the last commit (or branch) of the range', 400)
        const cmp = await get(`/compare/${encodeURIComponent(from)}...${encodeURIComponent(to)}`)
        const commits = (cmp.commits ?? []).map(commitOf)
        const last = commits.at(-1)
        return {
          title: `${from.slice(0, 12)} … ${to.slice(0, 12)} (${commits.length} commit${commits.length === 1 ? '' : 's'})`,
          url: cmp.html_url,
          branch: null,
          baseRef: from,
          headRef: to,
          author: last?.author ?? '',
          authorEmail: last?.email ?? '',
          description: commits.map((c) => `- ${c.message}`).join('\n').slice(0, 4000),
          commits,
          files: (cmp.files ?? []).map(fileOf),
        }
      }
      throw new GitError(`Unknown kind of review: ${what.kind}`, 400)
    },
  }
}
