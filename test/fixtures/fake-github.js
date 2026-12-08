// A small GitHub in memory (repository acme/shop) that keeps real commits: for git-push.test.js, and to try the app by hand.
import { zipSync } from 'fflate'
import { blobId } from '../../srv/lib/service/git-changes.js'

// ---------------------------------------------------------------- a GitHub in memory
export const hub = { blobs: new Map(), trees: new Map(), commits: new Map(), refs: new Map(), pulls: [], protectedBranch: null, n: 0 }
export const blob = (bytes) => {
  const b = Buffer.from(bytes)
  const id = blobId(b)
  hub.blobs.set(id, b)
  return id
}
export const commit = (files, parent, message) => {
  const sha = String(++hub.n).padStart(40, 'c')
  hub.trees.set('t' + sha, files)
  hub.commits.set(sha, { tree: 't' + sha, parent, message })
  return sha
}
export const filesAt = (ref) => hub.trees.get(hub.commits.get(hub.refs.get(ref) ?? ref)?.tree)
export const textAt = (ref, path) => hub.blobs.get(filesAt(ref).get(path)?.sha)?.toString('utf8')
/** Somebody else pushes. */
export const others = (branch, changes) => {
  const files = new Map(filesAt(branch))
  for (const [p, t] of Object.entries(changes)) t === null ? files.delete(p) : files.set(p, { sha: blob(t), mode: '100644' })
  hub.refs.set(branch, commit(files, hub.refs.get(branch), 'others'))
}
export const reply = (body, status = 200, type = 'application/json') => new Response(typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body), { status, headers: { 'content-type': type } })

export async function github(url, init) {
  const u = new URL(url)
  const p = decodeURIComponent(u.pathname.replace('/repos/acme/shop', ''))
  const body = init.body ? JSON.parse(init.body) : null
  if (init.method !== 'GET' && init.headers.authorization !== 'Bearer write-token') return reply({ message: 'Resource not accessible by personal access token' }, 403)
  if (p === '') return reply({ full_name: 'acme/shop', default_branch: 'main', private: true })
  if (p === '/branches') return reply([...hub.refs].map(([name, sha]) => ({ name, commit: { sha } })))
  let m
  if ((m = /^\/commits\/(.+)$/.exec(p))) return hub.refs.has(m[1]) ? reply(hub.refs.get(m[1]), 200, 'text/plain') : reply({ message: 'Not Found' }, 404)
  if ((m = /^\/zipball\/(.+)$/.exec(p))) return reply(zipSync(Object.fromEntries([...filesAt(m[1])].map(([f, e]) => ['acme-shop/' + f, new Uint8Array(hub.blobs.get(e.sha))]))), 200, 'application/zip')
  if ((m = /^\/git\/trees\/(.+)$/.exec(p))) return reply({ tree: [...(filesAt(m[1]) ?? [])].map(([path, e]) => ({ path, type: 'blob', ...e })) })
  if ((m = /^\/git\/blobs\/(.+)$/.exec(p))) return reply({ encoding: 'base64', content: hub.blobs.get(m[1]).toString('base64') })
  if ((m = /^\/git\/commits\/(.+)$/.exec(p))) return reply({ tree: { sha: hub.commits.get(m[1]).tree } })
  if (p === '/git/blobs') return reply({ sha: blob(Buffer.from(body.content, 'base64')) }, 201)
  if (p === '/git/trees') {
    const files = new Map(hub.trees.get(body.base_tree))
    for (const e of body.tree) e.sha === null ? files.delete(e.path) : files.set(e.path, { sha: e.sha, mode: e.mode })
    const sha = 'n' + ++hub.n
    hub.trees.set(sha, files)
    return reply({ sha }, 201)
  }
  if (p === '/git/commits') return reply({ sha: commit(hub.trees.get(body.tree), body.parents[0], body.message) }, 201)
  if (p === '/git/refs') {
    const name = body.ref.replace('refs/heads/', '')
    if (hub.refs.has(name)) return reply({ message: 'Reference already exists' }, 422)
    hub.refs.set(name, body.sha)
    return reply({}, 201)
  }
  if ((m = /^\/git\/refs\/heads\/(.+)$/.exec(p))) {
    if (m[1] === hub.protectedBranch) return reply({ message: 'Repository rule violations found' }, 422)
    if (body.force) throw new Error('a branch must never be forced')
    if (hub.commits.get(body.sha).parent !== hub.refs.get(m[1])) return reply({ message: 'Update is not a fast forward' }, 422)
    hub.refs.set(m[1], body.sha)
    return reply({})
  }
  if (p === '/pulls') {
    hub.pulls.push(body)
    return reply({ number: hub.pulls.length, html_url: 'https://github.com/acme/shop/pull/' + hub.pulls.length }, 201)
  }
  return reply({ message: 'Not Found ' + p }, 404)
}
