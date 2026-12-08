// Pushing back to Git: changes made in QuickDev (also accepted ones) as a commit on the branch or a new one, pulling
// without losing them, conflicts, switching branches, pull requests. A small GitHub in memory keeps real commits.
import cds from '@sap/cds'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { setGitFetch } from '../../srv/lib/review/git/index.js'
import { createAzure } from '../../srv/lib/review/git/azure.js'
import { blobId, branchProblem, changesAgainst, encodeLike, sameAsBlob } from '../../srv/lib/service/git-changes.js'
import { hub, blob, commit, filesAt, textAt, others, reply, github } from '../fixtures/fake-github.js'
import { friendlyGitError } from '../../srv/lib/review/git/http.js'

const { GET, POST } = cds.test(import.meta.dirname + '/../..')
const R = '/odata/v4/review'
const T = '/odata/v4/tour'
const act = async (name, body) => JSON.parse((await POST(`${R}/${name}`, body)).data.value)
const fn = async (name, pid) => JSON.parse((await GET(`${R}/${name}(projectID=${pid})`)).data.value)
const fails = (p) =>
  p.then(
    () => 'unexpected success',
    (e) => e.response?.data?.error?.message ?? e.message,
  )

const done = async (pid) => {
  for (let i = 0; i < 300; i++) {
    const j = await fn('gitJob', pid)
    if (j && j.status !== 'running') return j
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('the job did not end')
}
const pull = async (pid, o = {}) => (await act('syncFiles', { projectID: pid, ...o }), done(pid))
const push = async (pid, o = {}) => (await act('pushChanges', { projectID: pid, message: 'Add the tour', ...o }), done(pid))
const sources = async (pid) => (await GET(`${T}/Sources?$filter=project_ID eq ${pid}&$orderby=path`)).data.value
const write = async (pid, path, content) => {
  const row = (await sources(pid)).find((s) => s.path === path)
  return row ? POST(`${T}/saveFile`, { fileID: row.ID, content }) : POST(`${T}/createFile`, { projectID: pid, path, content, binary: false })
}
const read = async (pid, path) => {
  const row = (await sources(pid)).find((s) => s.path === path)
  return (await GET(`${T}/getFile(fileID=${row.ID})`)).data.content
}

describe('what differs from Git', () => {
  it('knows a file by its Git id, whatever its line ends', () => {
    expect(blobId('hello\n')).toBe('ce013625030ba8dba906f756967f9e9ca394464a') // git hash-object
    expect(sameAsBlob('a\nb\n', false, blobId('a\r\nb\r\n'))).toBe(true)
    expect(sameAsBlob('a\n', false, blobId('﻿a\n'))).toBe(true)
    expect(sameAsBlob('a\n', false, blobId('b\n'))).toBe(false)
  })
  it('commits a text with the line ends and the byte order mark of the file in Git', () => {
    expect(encodeLike('a\nB\n', false, Buffer.from('a\r\nb\r\n')).toString()).toBe('a\r\nB\r\n')
    expect(encodeLike('B', false, Buffer.from('﻿b')).toString()).toBe('﻿B')
    expect(() => encodeLike('x', false, Buffer.from([0x66, 0xfc, 0x72]))).toThrow() // Latin-1
  })
  it('finds a conflict only where both sides changed the file', () => {
    const row = (path, content, base, extra = {}) => ({ path, content, base, binary: false, hash: content, baseHash: base, deleted: false, ...extra })
    const t = (o) => new Map(Object.entries(o).map(([p, c]) => ['app/' + p, { id: blobId(c) }]))
    const base = t({ 'a.js': '1', 'b.js': '1', 'c.js': '1', 'd.js': '1' })
    const head = t({ 'a.js': '1', 'b.js': '2', 'c.js': '2', 'd.js': '1' })
    const out = changesAgainst([row('a.js', 'x', '1'), row('b.js', 'x', '1'), row('c.js', '1', '1'), row('d.js', '1', '1', { deleted: true }), row('e.js', 'n', null)], { base, head, folder: 'app' })
    expect(out.map((x) => [x.repoPath, x.status, x.conflict])).toEqual([['app/a.js', 'modified', false], ['app/b.js', 'modified', true], ['app/d.js', 'deleted', false], ['app/e.js', 'added', false]])
  })
  it('checks branch names and explains refused writes', () => {
    for (const ok of ['main', 'feature/guided-tour', 'v1.2']) expect(branchProblem(ok)).toBeNull()
    for (const bad of ['', 'a b', '-x', 'a..b', 'x.lock', 'a/', 'a~1', 'a//b']) expect(branchProblem(bad), bad).toBeTruthy()
    expect(friendlyGitError(403, 'github', 'Resource not accessible', false, true).message).toMatch(/read and write/)
    expect(friendlyGitError(403, 'azure', 'TF402455: Pushes to this branch are not permitted', false, true).message).toMatch(/protected/)
    expect(friendlyGitError(422, 'github', 'Validation Failed: A pull request already exists for acme:x', false, true).message).toMatch(/already an open pull request/)
  })
})

describe('pushing a project back to Git', () => {
  let pid
  beforeAll(async () => {
    const files = { 'webapp/manifest.json': '{"sap.app":{"id":"acme.shop"}}', 'webapp/Component.js': 'one\r\ntwo\r\n', 'webapp/old.js': 'old', 'run.sh': 'echo', 'README.md': '# Shop' }
    hub.refs.set('main', commit(new Map(Object.entries(files).map(([p, t]) => [p, { sha: blob(t), mode: p === 'run.sh' ? '100755' : '100644' }])), null, 'first'))
    setGitFetch(github)
    pid = (await POST(`${T}/Projects`, { name: `Push ${Math.random()}` })).data.ID
    await act('saveConnection', { projectID: pid, url: 'https://github.com/acme/shop', access: 'token', token: 'write-token' })
  })
  afterAll(() => setGitFetch(null))

  it('wants the files from Git first, and a token', async () => {
    expect(await fails(POST(`${R}/pushChanges`, { projectID: pid, message: 'x' }))).toMatch(/Pull the files from Git first/)
    expect((await pull(pid)).status).toBe('ok')
    expect(await fn('gitStatus', pid)).toMatchObject({ branch: 'main', canPush: true, pulled: true, behind: false, changes: [] })
  })

  it('pushes changed, new, removed and accepted files as one commit', async () => {
    await write(pid, 'webapp/Component.js', 'one\nTWO\n')
    await write(pid, 'run.sh', 'echo 2')
    await write(pid, 'webapp/tour.json', '{}')
    const old = (await sources(pid)).find((s) => s.path === 'webapp/old.js')
    await POST(`${T}/deleteFile`, { fileID: old.ID })
    // "accept all" empties the list of changes of the workspace; Git still has to get them, the removal too
    await POST(`${T}/acceptChanges`, { projectID: pid, fileIDs: [] })
    const s = await fn('gitStatus', pid)
    expect(s.changes).toEqual([
      { path: 'run.sh', status: 'modified', conflict: false },
      { path: 'webapp/Component.js', status: 'modified', conflict: false },
      { path: 'webapp/old.js', status: 'deleted', conflict: false },
      { path: 'webapp/tour.json', status: 'added', conflict: false },
    ])
    const j = await push(pid)
    expect(j).toMatchObject({ status: 'ok', result: { branch: 'main', files: 4, notes: [] } })
    expect(textAt('main', 'webapp/Component.js')).toBe('one\r\nTWO\r\n')
    expect(textAt('main', 'webapp/tour.json')).toBe('{}')
    expect(filesAt('main').has('webapp/old.js')).toBe(false)
    expect(filesAt('main').get('run.sh').mode).toBe('100755')
    expect(await fn('gitStatus', pid)).toMatchObject({ behind: false, changes: [] })
    expect((await GET(`${T}/getChanges(projectID=${pid})`)).data.value).toEqual([])
    expect((await push(pid)).text).toMatch(/nothing to push/)
  })

  it('pushes only the chosen files, on top of what others pushed, and gets theirs', async () => {
    others('main', { 'README.md': '# Shop 2' })
    await write(pid, 'webapp/a.js', 'a')
    await write(pid, 'webapp/b.js', 'b')
    expect(await fn('gitStatus', pid)).toMatchObject({ behind: true, changes: [{ path: 'webapp/a.js' }, { path: 'webapp/b.js' }] })
    const j = await push(pid, { paths: ['webapp/a.js'] })
    expect(j).toMatchObject({ status: 'ok', result: { files: 1, notes: [] } })
    expect(textAt('main', 'README.md')).toBe('# Shop 2')
    expect(await read(pid, 'README.md')).toBe('# Shop 2')
    expect(await read(pid, 'webapp/b.js')).toBe('b')
    expect(await fn('gitStatus', pid)).toMatchObject({ behind: false, changes: [{ path: 'webapp/b.js', status: 'added' }] })
  })

  it('never overwrites what others changed: stops, then keeps mine or takes theirs', async () => {
    await write(pid, 'README.md', '# Mine')
    others('main', { 'README.md': '# Theirs', 'webapp/new.js': 'n' })
    expect(await push(pid)).toMatchObject({ status: 'failed', conflicts: ['README.md'] })
    expect(await pull(pid)).toMatchObject({ status: 'failed', conflicts: ['README.md'] })
    expect(await read(pid, 'README.md')).toBe('# Mine')
    expect((await pull(pid, { conflicts: 'mine' })).status).toBe('ok')
    expect(await read(pid, 'README.md')).toBe('# Mine')
    expect(await read(pid, 'webapp/new.js')).toBe('n')
    others('main', { 'README.md': '# Theirs 2' })
    expect((await pull(pid, { conflicts: 'git' })).status).toBe('ok')
    expect(await read(pid, 'README.md')).toBe('# Theirs 2')
    expect(await read(pid, 'webapp/b.js')).toBe('b') // not part of the conflict: kept
  })

  it('pushes to a new branch with a pull request when the branch is protected, and works on it from then on', async () => {
    hub.protectedBranch = 'main'
    expect((await push(pid)).text).toMatch(/protected/)
    const j = await push(pid, { newBranch: 'feature/tour', pullRequest: true, message: 'Add b\n\nMore' })
    expect(j).toMatchObject({ status: 'ok', result: { branch: 'feature/tour', pull: { number: 1, target: 'main' } } })
    expect(hub.pulls[0]).toMatchObject({ head: 'feature/tour', base: 'main', title: 'Add b', body: 'More' })
    expect(textAt('feature/tour', 'webapp/b.js')).toBe('b')
    expect(filesAt('main').has('webapp/b.js')).toBe(false)
    expect(await fn('gitStatus', pid)).toMatchObject({ branch: 'feature/tour', behind: false, changes: [] })
  })

  it('switches branches and takes the changes along; creates a branch', async () => {
    await write(pid, 'webapp/c.js', 'c')
    await act('switchBranch', { projectID: pid, branch: 'main' })
    expect((await done(pid)).status).toBe('ok')
    expect(await fn('gitStatus', pid)).toMatchObject({ branch: 'main', changes: [{ path: 'webapp/c.js' }] })
    expect((await sources(pid)).some((s) => s.path === 'webapp/b.js')).toBe(false)
    expect((await act('createBranch', { projectID: pid, name: 'dev' })).branch).toBe('dev')
    expect(hub.refs.get('dev')).toBe(hub.refs.get('main'))
    expect(await fails(POST(`${R}/createBranch`, { projectID: pid, name: 'dev' }))).toMatch(/exists already/)
    expect(await fails(POST(`${R}/createBranch`, { projectID: pid, name: 'a b' }))).toMatch(/not a valid branch name/)
    expect((await push(pid)).result.branch).toBe('dev')
    expect(await act('createPullRequest', { projectID: pid, title: 'Dev' })).toMatchObject({ number: 2, source: 'dev', target: 'main' })
  })

  it('pulls without keeping when asked, and says what a read-only token needs', async () => {
    await write(pid, 'webapp/d.js', 'd')
    await act('saveConnection', { projectID: pid, url: 'https://github.com/acme/shop', access: 'token', token: 'read-token' })
    expect((await push(pid)).text).toMatch(/Contents: read and write/)
    expect((await pull(pid, { keep: false })).status).toBe('ok')
    expect(await fn('gitStatus', pid)).toMatchObject({ changes: [] })
    await act('saveConnection', { projectID: pid, url: 'https://github.com/acme/shop', access: 'public' })
    expect(await fails(POST(`${R}/pushChanges`, { projectID: pid, message: 'x' }))).toMatch(/Without an access token/)
  })
})

describe('Azure DevOps', () => {
  it('commits to a new branch, and removes it again when the commit is refused', async () => {
    const calls = []
    let refuse = false
    const fetch = async (url, init) => {
      const path = new URL(url).pathname.split('/shop')[1]
      calls.push([path, init.body && JSON.parse(init.body)])
      if (path === '/refs') return reply({ value: [{ success: true }] })
      if (path === '/pushes') return refuse ? reply({ message: 'TF402455: policy' }, 403) : reply({ commits: [{ commitId: 'f'.repeat(40) }] }, 201)
      if (path === '/pullrequests') return reply({ pullRequestId: 7 }, 201)
      return reply({}, 404)
    }
    const git = createAzure({ apiBase: 'https://dev.azure.com/acme', space: 'p', repo: 'shop', webUrl: 'https://dev.azure.com/acme/p/_git/shop' }, 'tok', { fetch })
    const base = 'a'.repeat(40)
    const c = { branch: 'x', parent: base, create: true, message: 'm', changes: [{ path: 'a.js', action: 'add', bytes: Buffer.from('hi') }, { path: 'b.js', action: 'delete' }] }
    expect((await git.commit(c)).sha).toBe('f'.repeat(40))
    expect(calls[0][1][0]).toEqual({ name: 'refs/heads/x', oldObjectId: '0'.repeat(40), newObjectId: base })
    expect(calls[1][1].refUpdates).toEqual([{ name: 'refs/heads/x', oldObjectId: base }])
    expect(calls[1][1].commits[0].changes).toEqual([{ changeType: 'add', item: { path: '/a.js' }, newContent: { content: 'aGk=', contentType: 'base64encoded' } }, { changeType: 'delete', item: { path: '/b.js' } }])
    expect(await git.createPull({ source: 'x', target: 'main', title: 't' })).toEqual({ number: 7, url: 'https://dev.azure.com/acme/p/_git/shop/pullrequest/7' })
    refuse = true
    await expect(git.commit(c)).rejects.toThrow(/protected/)
    expect(calls.at(-1)[1][0].newObjectId).toBe('0'.repeat(40))
  })
})
