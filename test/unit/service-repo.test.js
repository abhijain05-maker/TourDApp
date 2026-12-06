// The Git repository as the source of a project's files: public without a token, private with one, a branch and a folder,
// files pulled in the background with the rules of an upload. A fake GitHub answers.
import cds from '@sap/cds'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import { setGitFetch } from '../../srv/lib/review/git/index.js'
import { filesFromZip, normalizeFolder } from '../../srv/lib/service/repo-files.js'

const { GET, POST } = cds.test(import.meta.dirname + '/../..')
const R = '/odata/v4/review'
const T = '/odata/v4/tour'
const fails = (p) =>
  p.then(
    (r) => ({ status: r.status, message: 'unexpected success' }),
    (e) => ({ status: e.response?.status, message: e.response?.data?.error?.message ?? e.message }),
  )
const act = async (name, body) => JSON.parse((await POST(`${R}/${name}`, body)).data.value)
const info = async (pid) => JSON.parse((await GET(`${R}/projectInfo(projectID=${pid})`)).data.value)

const VIEW = '<mvc:View xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m"><Button id="save" text="Save"/></mvc:View>'
const MANIFEST = JSON.stringify({ 'sap.app': { id: 'acme.shop' }, 'sap.ui5': { rootView: { viewName: 'acme.shop.view.Main' } } })
// GitHub's zip: everything in one top folder
const ZIP = zipSync({
  'acme-open-abc1234/README.md': strToU8('# Open shop'),
  'acme-open-abc1234/package.json': strToU8('{"name":"open-shop","dependencies":{"@sap/cds":"^9"}}'),
  'acme-open-abc1234/app/shop/webapp/manifest.json': strToU8(MANIFEST),
  'acme-open-abc1234/app/shop/webapp/view/Main.view.xml': strToU8(VIEW),
  'acme-open-abc1234/app/shop/webapp/img/logo.png': new Uint8Array([137, 80, 78, 71, 0, 1, 2]),
  'acme-open-abc1234/node_modules/x/index.js': strToU8('module.exports = 1'),
  'acme-open-abc1234/.env': strToU8('SECRET=1'),
  'acme-open-abc1234/srv/cat-service.cds': strToU8('service CatalogService {}'),
})
const seen = []

function reply(body, status = 200, type = 'application/json') {
  return new Response(typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body), { status, headers: { 'content-type': type } })
}

async function fakeFetch(url, init) {
  const u = new URL(url)
  const auth = init.headers.authorization
  seen.push({ path: u.pathname, auth: auth ?? null })
  if (u.host !== 'api.github.com') throw new Error('unexpected host ' + u.host)
  // acme/open is public; acme/secret needs a token
  const [, , owner, repo, ...rest] = u.pathname.split('/')
  const p = rest.length ? '/' + rest.join('/') : ''
  if (repo === 'secret' && auth !== 'Bearer good-token') return reply({ message: 'Not Found' }, 404)
  if (owner !== 'acme' || !['open', 'secret'].includes(repo)) return reply({ message: 'Not Found' }, 404)
  if (p === '') return reply({ full_name: `acme/${repo}`, default_branch: 'main', private: repo === 'secret', html_url: `https://github.com/acme/${repo}` })
  if (p === '/branches') return reply([{ name: 'main', commit: { sha: 'abc1234' } }, { name: 'develop', commit: { sha: 'def5678' } }])
  if (p === '/commits/main' || p === '/commits/develop') {
    expect(init.headers.accept).toBe('application/vnd.github.sha')
    return reply(p.endsWith('main') ? 'abc1234abc1234' : 'def5678def5678', 200, 'text/plain')
  }
  if (p.startsWith('/zipball/')) return reply(ZIP, 200, 'application/zip')
  return reply({ message: 'Not Found' }, 404)
}

async function synced(pid) {
  for (let i = 0; i < 200; i++) {
    const c = (await info(pid)).connection
    if (c.sync && c.sync.status !== 'running') return c
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error('the files did not arrive')
}

describe('the files of a Git repository', () => {
  it('unpacks a zip with the rules of an upload', () => {
    const r = filesFromZip(ZIP, { topFolder: true })
    expect(r.files.map((f) => f.path)).toEqual(['README.md', 'app/shop/webapp/img/logo.png', 'app/shop/webapp/manifest.json', 'app/shop/webapp/view/Main.view.xml', 'package.json', 'srv/cat-service.cds'])
    expect(r.files.find((f) => f.path.endsWith('.png'))).toMatchObject({ binary: true, content: Buffer.from([137, 80, 78, 71, 0, 1, 2]).toString('base64') })
    expect(r.ignored).toBe(2) // node_modules and .env
    const inner = filesFromZip(ZIP, { topFolder: true, folder: '/app\\shop/' })
    expect(inner.files.map((f) => f.path)).toEqual(['webapp/img/logo.png', 'webapp/manifest.json', 'webapp/view/Main.view.xml'])
    expect(filesFromZip(ZIP, { topFolder: true, folder: 'nope' })).toMatchObject({ files: [], folderFound: false })
    expect(() => normalizeFolder('../etc')).toThrow(/not a folder/)
  })
})

describe('the Git repository of a project', () => {
  let pid
  beforeAll(async () => {
    setGitFetch(fakeFetch)
    pid = (await POST(`${T}/Projects`, { name: `Repo ${Math.random()}` })).data.ID
  })
  afterAll(() => setGitFetch(null))

  it('checks a repository before anything is stored: public without a token, private with one', async () => {
    const open = await act('checkRepository', { url: 'https://github.com/acme/open', access: 'public' })
    expect(open).toMatchObject({ name: 'acme/open', defaultBranch: 'main', private: false, access: 'public', branches: ['main', 'develop'] })
    expect(seen.filter((s) => s.path.startsWith('/repos/acme/open')).every((s) => s.auth === null)).toBe(true)
    // a private repository without a token: what to do, not "the token is wrong"
    expect(await fails(POST(`${R}/checkRepository`, { url: 'https://github.com/acme/secret', access: 'public' }))).toMatchObject({ status: 404, message: expect.stringMatching(/without a token: it is private.*add an access token/) })
    expect(await fails(POST(`${R}/checkRepository`, { url: 'https://github.com/acme/secret', access: 'token' }))).toMatchObject({ status: 400, message: 'Enter the access token' })
    expect(await act('checkRepository', { url: 'https://github.com/acme/secret', access: 'token', token: 'good-token' })).toMatchObject({ private: true, access: 'token' })
  })

  it('connects a public repository, pulls its files in the background, and pulls another branch and folder', async () => {
    const c = await act('saveConnection', { projectID: pid, url: 'https://github.com/acme/open', access: 'public' })
    expect(c).toMatchObject({ access: 'public', branch: 'main', folder: '', tokenHint: null, status: 'ok', sync: null })
    const started = await act('syncFiles', { projectID: pid })
    expect(started.sync.status).toBe('running')
    const done = await synced(pid)
    expect(done.sync).toMatchObject({ status: 'ok', sha: 'abc1234abc1234', files: 6 })
    expect(done.sync.text).toMatch(/6 files from main, 2 left out/)
    const files = (await GET(`${T}/Sources?$filter=project_ID eq ${pid}&$select=path,binary`)).data.value
    expect(files.map((f) => f.path).sort()).toContain('app/shop/webapp/view/Main.view.xml')
    expect(files.find((f) => f.path.endsWith('.png')).binary).toBe(true)
    // the app's folder and another branch: the files are replaced
    const moved = await act('saveConnection', { projectID: pid, url: 'https://github.com/acme/open', access: 'public', branch: 'develop', folder: 'app/shop' })
    expect(moved).toMatchObject({ branch: 'develop', folder: 'app/shop' })
    await act('syncFiles', { projectID: pid })
    expect((await synced(pid)).sync).toMatchObject({ status: 'ok', sha: 'def5678def5678', files: 3 })
    const after = (await GET(`${T}/Sources?$filter=project_ID eq ${pid}&$select=path`)).data.value.map((f) => f.path).sort()
    expect(after).toEqual(['webapp/img/logo.png', 'webapp/manifest.json', 'webapp/view/Main.view.xml'])
  })

  it('reports a folder that is not there instead of emptying the project', async () => {
    await act('saveConnection', { projectID: pid, url: 'https://github.com/acme/open', access: 'public', folder: 'apps/none' })
    await act('syncFiles', { projectID: pid })
    const c = await synced(pid)
    expect(c.sync).toMatchObject({ status: 'failed', text: expect.stringMatching(/no folder "apps\/none"/) })
    expect((await GET(`${T}/Sources?$filter=project_ID eq ${pid}&$select=path`)).data.value).toHaveLength(3)
  })

  it('the agent creates a project from a public repository: connected, files pulled, rule pack added', async () => {
    const r = JSON.parse((await POST('/odata/v4/quickdev/agentConfirm', { input: JSON.stringify({ call: { tool: 'create_project', args: { name: 'From Git', repoUrl: 'https://github.com/acme/open', packs: 'security, cap' } } }) })).data.value)
    expect(r.failed).toBeUndefined()
    expect(r.reply).toMatch(/being pulled from \*\*acme \/ open\*\*/)
    const id = r.ui[0].hash.split('/')[1]
    expect((await synced(id)).sync).toMatchObject({ status: 'ok', files: 6 })
    expect(JSON.parse((await GET(`${R}/listRules(projectID=${id})`)).data.value).length).toBe(13)
    // a private repository cannot be connected by the agent: the project is made, the settings open
    const p = JSON.parse((await POST('/odata/v4/quickdev/agentConfirm', { input: JSON.stringify({ call: { tool: 'create_project', args: { name: 'Private one', repoUrl: 'https://github.com/acme/secret' } } }) })).data.value)
    expect(p.reply).toMatch(/not connected: .*without a token/)
    expect(p.ui[0].hash).toMatch(/\/settings$/)
  })

  it('switches a public repository to a token and back', async () => {
    const priv = await act('saveConnection', { projectID: pid, url: 'https://github.com/acme/secret', access: 'token', token: 'good-token', folder: '' })
    expect(priv).toMatchObject({ access: 'token', tokenHint: 'oken', folder: '' })
    expect(JSON.stringify(priv)).not.toContain('good-token')
    // the token stays when only the branch changes
    expect(await act('saveConnection', { projectID: pid, url: 'https://github.com/acme/secret', branch: 'develop' })).toMatchObject({ access: 'token', branch: 'develop' })
    expect(await act('saveConnection', { projectID: pid, url: 'https://github.com/acme/open', access: 'public' })).toMatchObject({ access: 'public', tokenHint: null })
  })
})
