import cds from '@sap/cds'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { registerProvider } from '../../srv/lib/llm/provider.js'
import { setGitFetch } from '../../srv/lib/review/git/index.js'

const { GET, POST, DELETE } = cds.test(import.meta.dirname + '/../..')
const R = '/odata/v4/review'
const T = '/odata/v4/tour'
const fails = (p) =>
  p.then(
    (r) => ({ status: r.status, message: 'unexpected success' }),
    (e) => ({ status: e.response?.status, message: e.response?.data?.error?.message ?? e.message }),
  )
const fn = async (name) => JSON.parse((await GET(`${R}/${name}`)).data.value)
const act = async (name, body) => JSON.parse((await POST(`${R}/${name}`, body)).data.value)

// ---------------------------------------------------------------- a fake GitHub and a fake Azure DevOps

const GH_PATCH = ['@@ -1,3 +1,5 @@', " const cds = require('@sap/cds')", "+const password = 'SuperSecret123'", '+console.log(password)', ' module.exports = cds.service.impl(function () {', ' })'].join('\n')
const AZ_OLD = "const a = 1\nmodule.exports = a\n"
const AZ_NEW = "const a = 1\nconst url = 'https://my.s4hana.ondemand.com/sap'\nmodule.exports = a\n"
const seen = []

function reply(body, status = 200, type = 'application/json') {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } })
}

async function fakeFetch(url, init) {
  const u = new URL(url)
  const auth = init.headers.authorization
  seen.push(u.pathname + u.search)
  if (u.host === 'api.github.com') {
    if (auth !== 'Bearer good-token') return reply({ message: 'Bad credentials' }, 401)
    const p = u.pathname.replace('/repos/acme/shop', '')
    if (p === '') return reply({ full_name: 'acme/shop', default_branch: 'main', private: true, html_url: 'https://github.com/acme/shop' })
    if (p === '/branches') return reply([{ name: 'main', commit: { sha: 'aaa' } }, { name: 'feature/discount', commit: { sha: 'bbb' } }])
    if (p === '/pulls') return reply([{ number: 7, title: 'Add discount', user: { login: 'dev1' }, head: { ref: 'feature/discount' }, base: { ref: 'main' }, updated_at: '2026-12-01T10:00:00Z', html_url: 'https://github.com/acme/shop/pull/7' }])
    if (p === '/pulls/7') return reply({ number: 7, title: 'Add discount', body: 'Adds a discount', user: { login: 'dev1' }, head: { ref: 'feature/discount', sha: 'bbb' }, base: { ref: 'main', sha: 'aaa' }, html_url: 'https://github.com/acme/shop/pull/7' })
    if (p === '/pulls/7/files')
      return reply([
        { filename: 'srv/cat-service.js', status: 'modified', additions: 2, deletions: 0, patch: GH_PATCH },
        { filename: 'package-lock.json', status: 'modified', additions: 10, deletions: 2, patch: '@@ -1 +1 @@\n-a\n+b' },
        { filename: 'img/logo.png', status: 'added', additions: 0, deletions: 0 },
      ])
    if (p === '/pulls/7/commits') return reply([{ sha: 'bbb1234567', commit: { message: 'Add discount\n\nbody', author: { name: 'Dev One', email: 'dev1@acme.com', date: '2026-12-01T09:00:00Z' } } }])
    if (p === '/commits') return reply([{ sha: 'bbb1234567', commit: { message: 'Add discount', author: { name: 'Dev One', email: 'dev1@acme.com', date: '2026-12-01T09:00:00Z' } } }])
    return reply({ message: 'Not Found' }, 404)
  }
  if (u.host === 'dev.azure.com') {
    if (auth !== 'Basic ' + Buffer.from(':az-good').toString('base64')) return reply('<html>Sign in</html>', 203, 'text/html')
    const base = '/acme/Sales/_apis/git/repositories/orders'
    if (!u.pathname.startsWith(base) || u.searchParams.get('api-version') !== '7.1') return reply({ message: 'no' }, 404)
    const p = u.pathname.slice(base.length)
    const q = u.searchParams
    if (p === '') return reply({ name: 'orders', project: { name: 'Sales' }, defaultBranch: 'refs/heads/main', webUrl: 'https://dev.azure.com/acme/Sales/_git/orders' })
    if (p === '/pullrequests/3') return reply({ pullRequestId: 3, title: 'Call S/4', description: 'd', createdBy: { displayName: 'Dev Two', uniqueName: 'dev2@acme.com' }, sourceRefName: 'refs/heads/s4', targetRefName: 'refs/heads/main', lastMergeSourceCommit: { commitId: 's1' }, lastMergeTargetCommit: { commitId: 't1' } })
    if (p === '/pullrequests/3/commits') return reply({ value: [{ commitId: 's1', comment: 'Call S/4', author: { name: 'Dev Two', email: 'dev2@acme.com', date: '2026-12-02' } }] })
    if (p === '/diffs/commits') {
      expect(q.get('diffCommonCommit')).toBe('true')
      return reply({ commonCommit: 'c0', allChangesIncluded: true, changes: [{ item: { path: '/srv/orders.js', gitObjectType: 'blob' }, changeType: 'edit' }, { item: { path: '/srv', isFolder: true }, changeType: 'edit' }] })
    }
    if (p === '/items') {
      const v = q.get('versionDescriptor.version')
      return reply({ content: v === 'c0' ? AZ_OLD : v === 's1' ? AZ_NEW : '' })
    }
    if (p === '/pullrequests') return reply({ value: [{ pullRequestId: 3, title: 'Call S/4', createdBy: { displayName: 'Dev Two' }, sourceRefName: 'refs/heads/s4', targetRefName: 'refs/heads/main', creationDate: '2026-12-02' }] })
    return reply({ message: 'no' }, 404)
  }
  throw new Error('unexpected host ' + u.host)
}

// ---------------------------------------------------------------- a fake AI

const aiCalls = []
registerProvider({
  id: 'fake-review-ai',
  label: 'Fake AI',
  isConfigured: () => true,
  defaultModel: () => 'fake-1',
  async complete(req) {
    aiCalls.push(req.schemaName)
    if (req.schemaName === 'code_review') {
      const file = /### File: (\S+)/.exec(req.messages[0].content)[1]
      const findings =
        file === 'srv/cat-service.js'
          ? [{ ruleCode: 'CAP-003', file, line: 3, endLine: 3, severity: 'minor', category: 'maintainability', title: 'console.log in service', explanation: 'Use cds.log.', suggestion: "const LOG = cds.log('cat'); LOG.debug('...')", confidence: 'high' }]
          : [{ ruleCode: 'SEC-004', file, line: 2, endLine: 2, severity: 'major', category: 'security', title: 'Hard-coded S/4 URL', explanation: 'Use a destination.', suggestion: "const url = await getDestination('S4')", confidence: 'high' }]
      return { text: JSON.stringify({ findings }), usage: { inputTokens: 100, outputTokens: 20 } }
    }
    if (req.schemaName === 'review_summary') return { text: JSON.stringify({ text: 'Remove the password.', strengths: ['Small change'], focus: ['Secrets'] }), usage: {} }
    if (req.schemaName === 'guideline_rules')
      return { text: JSON.stringify({ rules: [{ code: 'NAME-001', title: 'Plural entity names', description: 'Entities are plural.', severity: 'minor', category: 'naming', appliesTo: '**/*.cds', source: 'Naming', bad: 'entity Book', good: 'entity Books' }] }), usage: {} }
    throw new Error('unexpected schema ' + req.schemaName)
  },
})

async function finished(ID) {
  for (let i = 0; i < 100; i++) {
    const s = await fn(`reviewStatus(ID=${ID})`)
    if (s.status !== 'running') return s
    await new Promise((r) => setTimeout(r, 30))
  }
  throw new Error('review did not finish')
}

describe('QuickReview service', () => {
  let pid, azPid, firstReview

  beforeAll(async () => {
    setGitFetch(fakeFetch)
    pid = (await POST(`${T}/Projects`, { name: `QR ${Math.random()}` })).data.ID
    azPid = (await POST(`${T}/Projects`, { name: `QR Azure ${Math.random()}` })).data.ID
  })
  afterAll(() => setGitFetch(null))

  it('describes its vocabulary', async () => {
    const meta = await fn('reviewMeta()')
    expect(meta.severities.map((s) => s.id)).toEqual(['blocker', 'major', 'minor', 'info'])
    expect(meta.packs.map((p) => p.id)).toEqual(['security', 'cap', 'ui5', 'js'])
    expect(meta.providers.map((p) => p.id)).toEqual(['github', 'azure'])
  })

  it('connects a GitHub repository only with a working token, and never returns it', async () => {
    expect(await fails(POST(`${R}/saveConnection`, { projectID: pid, url: 'https://github.com/acme/shop', token: 'wrong' }))).toMatchObject({ status: 400, message: expect.stringMatching(/rejected the token/) })
    expect(await fails(POST(`${R}/saveConnection`, { projectID: pid, url: 'https://evil.example.com/a/b', token: 'x' }))).toMatchObject({ status: 400 })
    expect(await fails(POST(`${R}/saveConnection`, { projectID: pid, url: 'https://github.com/acme/shop', provider: 'azure', token: 'x' }))).toMatchObject({ status: 400, message: expect.stringMatching(/GitHub, not Azure/) })
    const c = await act('saveConnection', { projectID: pid, url: 'https://github.com/acme/shop', provider: 'github', token: 'good-token' })
    expect(c).toMatchObject({ provider: 'github', name: 'acme / shop', defaultBranch: 'main', status: 'ok', tokenHint: 'oken' })
    expect(JSON.stringify(c)).not.toContain('good-token')
    expect(c.tokenEnc).toBeUndefined()
    const { Connections } = cds.entities('review')
    const row = await SELECT.one.from(Connections).where({ project_ID: pid })
    expect(row.tokenEnc).not.toContain('good-token')
    // changing the address keeps the token
    expect(await act('saveConnection', { projectID: pid, url: 'github.com/acme/shop.git', token: '' })).toMatchObject({ status: 'ok' })
  })

  it('lists pull requests, branches and commits', async () => {
    expect((await fn(`pulls(projectID=${pid},state='open')`))[0]).toMatchObject({ number: 7, title: 'Add discount', source: 'feature/discount', target: 'main' })
    expect((await fn(`branches(projectID=${pid})`)).map((b) => b.name)).toEqual(['main', 'feature/discount'])
    expect((await fn(`commits(projectID=${pid},branch='main')`))[0]).toMatchObject({ short: 'bbb1234', author: 'Dev One' })
    expect(await act('testConnection', { projectID: pid })).toMatchObject({ status: 'ok', statusText: 'Connected to acme/shop' })
  })

  it('needs rules with patterns to review without AI', async () => {
    expect(await fails(POST(`${R}/startReview`, { projectID: pid, kind: 'pr', number: 7, provider: 'rules' }))).toMatchObject({ status: 400, message: expect.stringMatching(/rule pack/) })
    expect(await fails(POST(`${R}/startReview`, { projectID: pid, kind: 'pr', provider: 'rules' }))).toMatchObject({ status: 400 })
    expect(await act('addPack', { projectID: pid, pack: 'security' })).toMatchObject({ added: 7 })
    expect(await act('addPack', { projectID: pid, pack: 'security' })).toMatchObject({ added: 0, skipped: 7 })
    expect(await act('addPack', { projectID: pid, pack: 'cap' })).toMatchObject({ added: 6 })
  })

  it('reviews a GitHub pull request with the AI in the background', async () => {
    const started = await act('startReview', { projectID: pid, kind: 'pr', number: 7, provider: 'fake-review-ai' })
    expect(started).toMatchObject({ code: 'RV-001', status: 'running' })
    const status = await finished(started.ID)
    expect(status).toMatchObject({ status: 'done', progress: 100, gate: 'fail' })
    const r = await fn(`getReview(ID=${started.ID})`)
    firstReview = r
    expect(r).toMatchObject({ title: 'Add discount', author: 'dev1', authorEmail: 'dev1@acme.com', branch: 'feature/discount', files: 1, skipped: 2, provider: 'fake-review-ai', model: 'fake-1' })
    expect(r.findings.map((f) => `${f.ruleCode}:${f.line}:${f.origin}`).sort()).toEqual(['CAP-003:3:ai', 'SEC-001:2:check'])
    expect(r.summary.text).toBe('Remove the password.')
    expect(r.diff.files[0]).toMatchObject({ path: 'srv/cat-service.js', additions: 2 })
    expect(r.diff.skipped.map((s) => s.reason).sort()).toEqual(['binary', 'skip pattern'])
    expect(r.connection.webUrl).toBe('https://github.com/acme/shop')
    expect(aiCalls).toContain('code_review')
    // the lock file was not even sent to the AI
    expect(r.counts).toMatchObject({ blocker: 1, minor: 1, total: 2 })
  })

  it('a dismissed finding updates the counts and stays dismissed in the next review', async () => {
    const sec = firstReview.findings.find((f) => f.ruleCode === 'SEC-001')
    const res = await act('setFinding', { ID: sec.ID, state: 'dismissed', note: 'Test data only' })
    expect(res).toMatchObject({ counts: { blocker: 0, minor: 1, total: 1 }, gate: 'pass' })
    expect(await fails(POST(`${R}/setFinding`, { ID: sec.ID, state: 'maybe' }))).toMatchObject({ status: 400 })
    const again = await act('startReview', { projectID: pid, kind: 'pr', number: 7, provider: 'fake-review-ai' })
    await finished(again.ID)
    const r = await fn(`getReview(ID=${again.ID})`)
    expect(r.code).toBe('RV-002')
    expect(r.findings.find((f) => f.ruleCode === 'SEC-001')).toMatchObject({ state: 'dismissed', note: 'Dismissed in an earlier review: Test data only' })
    expect(r.gate).toBe('pass')
    const list = await fn(`listReviews(projectID=${pid})`)
    expect(list.map((x) => x.code)).toEqual(['RV-002', 'RV-001'])
  })

  it('downloads the review as PDF and Markdown', async () => {
    const pdf = await GET(`/quickreview/review/${firstReview.ID}/report.pdf`, { responseType: 'arraybuffer' })
    expect(pdf.headers['content-type']).toBe('application/pdf')
    expect(pdf.headers['content-disposition']).toMatch(/attachment; filename=".*-rv-001-code-review\.pdf"/)
    expect(Buffer.from(pdf.data).subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
    const md = await GET(`/quickreview/review/${firstReview.ID}/report.md?all=1`)
    expect(md.data).toContain('# Code review RV-001: Add discount')
    expect(md.data).toContain('No credentials in code') // the dismissed one, because all=1
    expect(await fails(GET(`/quickreview/review/00000000-0000-0000-0000-000000000000/report.pdf`))).toMatchObject({ status: 404 })
  })

  it('reviews a pattern-only run (no AI) of a single commit', async () => {
    const started = await act('startReview', { projectID: pid, kind: 'commit', sha: 'bbb1234567', provider: 'rules' })
    // GitHub answers 404 for this commit in the fake: the review fails with a clear message
    const s = await finished(started.ID)
    expect(s).toMatchObject({ status: 'failed' })
    expect(s.error).toMatch(/did not find it/)
  })

  it('turns a guideline document into proposed rules, with and without AI', async () => {
    const md = '# Guide\n## Naming\n- Entity names must be plural nouns.\n- Services should end with Service.\n'
    // a guideline belongs to a project (each client has its own)
    expect(await fails(POST(`${R}/uploadGuideline`, { projectID: null, name: 'guide.md', content: md, isText: true, provider: 'rules' }))).toMatchObject({ status: 400, message: expect.stringMatching(/belong to a project/) })
    const plain = await act('uploadGuideline', { projectID: azPid, name: 'guide.md', content: Buffer.from(md).toString('base64'), provider: 'rules' })
    expect(plain.usedAi).toBe(false)
    expect(plain.proposals.map((r) => r.title)).toEqual(['Entity names must be plural nouns', 'Services should end with Service'])
    const ai = await act('uploadGuideline', { projectID: pid, name: 'guide.md', content: md, isText: true, provider: 'fake-review-ai' })
    expect(ai).toMatchObject({ usedAi: true, proposals: [{ code: 'NAME-001', title: 'Plural entity names', appliesTo: '**/*.cds' }] })
    expect(await act('saveRules', { projectID: azPid, guidelineID: plain.guideline.ID, rules: JSON.stringify(plain.proposals) })).toEqual({ added: 2 })
    // the other project does not see them
    const rules = await fn(`listRules(projectID=${pid})`)
    expect(rules.every((r) => r.scope === 'project')).toBe(true)
    expect(rules.map((r) => r.guidelineName)).not.toContain('guide.md')
    expect(rules.length).toBe(13)
    expect((await fn(`listGuidelines(projectID=${pid})`)).map((d) => d.name)).toEqual(['guide.md'])
    expect((await fn(`listGuidelines(projectID=${azPid})`)).map((d) => d.rules)).toEqual([2])
  })

  it('edits rules and refuses broken patterns or duplicate codes', async () => {
    const r = await act('saveRule', { projectID: pid, data: JSON.stringify({ code: 'my-001', title: 'No TODO', severity: 'info', check: 'TODO', appliesTo: '**/*.js' }) })
    expect(r).toMatchObject({ code: 'MY-001', origin: 'manual', enabled: true })
    expect(await fails(POST(`${R}/saveRule`, { projectID: pid, data: JSON.stringify({ code: 'MY-001', title: 'x' }) }))).toMatchObject({ status: 400, message: expect.stringMatching(/already/) })
    expect(await fails(POST(`${R}/saveRule`, { projectID: pid, data: JSON.stringify({ title: 'x', check: '(' }) }))).toMatchObject({ status: 400, message: expect.stringMatching(/regular expression/) })
    expect(await act('saveRule', { ID: r.ID, data: JSON.stringify({ enabled: false }) })).toMatchObject({ enabled: false })
    expect((await POST(`${R}/setRulesEnabled`, { IDs: JSON.stringify([r.ID]), enabled: true })).data.value).toBe(1)
    await POST(`${R}/deleteRule`, { ID: r.ID })
    expect((await fn(`listRules(projectID=${pid})`)).some((x) => x.ID === r.ID)).toBe(false)
  })

  it('reviews an Azure DevOps pull request: the patch is made from both file versions', async () => {
    expect(await fails(POST(`${R}/saveConnection`, { projectID: azPid, url: 'https://dev.azure.com/acme/Sales/_git/orders', token: 'bad' }))).toMatchObject({ status: 400, message: expect.stringMatching(/Azure DevOps rejected the token/) })
    expect(await act('saveConnection', { projectID: azPid, url: 'https://dev.azure.com/acme/Sales/_git/orders', token: 'az-good' })).toMatchObject({ provider: 'azure', name: 'acme / Sales / orders', defaultBranch: 'main' })
    expect((await fn(`pulls(projectID=${azPid},state='open')`))[0]).toMatchObject({ number: 3, source: 's4', url: 'https://dev.azure.com/acme/Sales/_git/orders/pullrequest/3' })
    await act('addPack', { projectID: azPid, pack: 'security' })
    const started = await act('startReview', { projectID: azPid, kind: 'pr', number: 3, provider: 'fake-review-ai' })
    expect(await finished(started.ID)).toMatchObject({ status: 'done' })
    const r = await fn(`getReview(ID=${started.ID})`)
    expect(r).toMatchObject({ title: 'Call S/4', author: 'Dev Two', branch: 's4', baseRef: 'main', files: 1 })
    expect(r.diff.files[0].patch).toContain("+const url = 'https://my.s4hana.ondemand.com/sap'")
    // the pattern and the AI found the same problem: one finding, the AI's (it has a fix)
    expect(r.findings.map((f) => `${f.ruleCode}:${f.line}:${f.origin}`)).toEqual(['SEC-004:2:ai'])
    expect(r.findings[0].suggestion).toContain('getDestination')
  })

  it('shows every project with its repository in the overview', async () => {
    const o = await fn('overview()')
    const p = o.projects.find((x) => x.ID === pid)
    expect(p).toMatchObject({ reviews: 3, connection: { provider: 'github', status: 'ok' }, last: { code: 'RV-003' } })
  })

  it('saves settings and deletes everything with the project', async () => {
    const s = await act('saveSettings', { projectID: pid, data: JSON.stringify({ skip: 'docs/**\n**/*.md', gate: { blocker: 0, major: 0 }, general: false }) })
    expect(s.settings).toMatchObject({ skip: ['docs/**', '**/*.md'], gate: { blocker: 0, major: 0 }, general: false, maxFiles: 80 })
    await DELETE(`${T}/Projects(${pid})`)
    const { Reviews, Findings, Connections, Rules } = cds.entities('review')
    expect(await SELECT.from(Reviews).where({ project_ID: pid })).toEqual([])
    expect(await SELECT.from(Findings).where({ project_ID: pid })).toEqual([])
    expect(await SELECT.from(Connections).where({ project_ID: pid })).toEqual([])
    expect(await SELECT.from(Rules).where({ project_ID: pid })).toEqual([])
  })

  it('writes only through its actions', async () => {
    expect(await fails(POST(`${R}/Projects`, { name: 'x' }))).toMatchObject({ status: 405 })
  })
})
