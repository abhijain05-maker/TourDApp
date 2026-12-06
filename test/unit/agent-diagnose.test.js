// QuickDev Agent troubleshooting: the errors it may see (server and page), the data it may read (never secrets), the
// checks of a project, and the answers without AI.
import cds from '@sap/cds'
import { describe, it, expect, beforeAll } from 'vitest'
import { pageErrorsOf, pathOf, recordError, recentErrors, clearErrors } from '../../srv/lib/agent/diagnostics.js'
import { columnsOf, TABLES } from '../../srv/lib/agent/diagnose.js'
import { pageErrorText } from '../../srv/lib/agent/loop.js'
import { createTools } from '../../srv/lib/agent/tools.js'

const { POST } = cds.test(import.meta.dirname + '/../..')
const Q = '/odata/v4/quickdev'
const agent = async (input) => JSON.parse((await POST(`${Q}/agent`, { input: JSON.stringify(input) })).data.value)
const ask = async (service, event, data) => (await cds.connect.to(service)).send(event, data)

describe('what the agent may see of errors', () => {
  it('trims the errors the page sends and masks secrets in them', () => {
    const list = pageErrorsOf([
      { at: '2026-12-06T10:42:01.000Z', kind: 'request', method: 'post', url: 'https://x.example/odata/v4/review/syncFiles?key=AIzaSyA1234567890123456789012345678901', status: 500, message: 'failed, token: "abcd1234secret"' },
      { kind: 'nonsense', message: 'x'.repeat(900) },
      'not an object',
      { kind: 'resource' }, // nothing to say
    ])
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ kind: 'request', method: 'POST', status: 500, url: 'https://x.example/odata/v4/review/syncFiles' })
    expect(list[0].message).not.toContain('abcd1234secret')
    expect(list[1].kind).toBe('error')
    expect(list[1].message.length).toBeLessThanOrEqual(301)
    expect(pageErrorsOf(null)).toEqual([])
    expect(pageErrorsOf(new Array(50).fill({ message: 'e' }))).toHaveLength(20)
  })

  it('keeps addresses without their query', () => {
    expect(pathOf('/odata/v4/tour/Projects?$filter=x&key=1')).toBe('/odata/v4/tour/Projects')
    expect(pathOf('https://ui5.sap.com/1.148/resources/sap-ui-core.js?x=1')).toBe('https://ui5.sap.com/1.148/resources/sap-ui-core.js')
  })

  it('shows a user the server errors of a project, or their own', () => {
    clearErrors()
    recordError({ service: 'ReviewService', event: 'syncFiles', status: 502, message: 'GitHub answered 502', projectID: 'p1', user: 'alice' })
    recordError({ service: 'TourService', event: 'saveFile', status: 400, message: 'bad path', projectID: 'p2', user: 'bob' })
    recordError({ service: 'QuickDevService', event: 'home', status: 500, message: 'boom', user: 'alice' })
    expect(recentErrors({ projectID: 'p1' }).map((e) => e.event)).toEqual(['syncFiles'])
    expect(recentErrors({ user: 'alice' }).map((e) => e.event)).toEqual(['home', 'syncFiles'])
    expect(recentErrors({ user: 'alice' })[0]).not.toHaveProperty('user')
  })

  it('puts the page errors into the prompt only when there are some', () => {
    expect(pageErrorText([])).toBe('')
    expect(pageErrorText([{ at: '2026-12-06T10:42:01.000Z', kind: 'request', method: 'GET', url: '/x', status: 403, message: 'Forbidden' }])).toContain('request GET /x → 403: Forbidden')
  })
})

describe('the data the agent may read', () => {
  it('never includes secrets, file contents or diffs', () => {
    const conn = columnsOf(cds.model.definitions['review.Connections'])
    expect(conn).toEqual(expect.arrayContaining(['url', 'syncStatus', 'syncText', 'project_ID']))
    expect(conn).not.toContain('tokenEnc')
    expect(conn).not.toContain('tokenHint')
    const files = columnsOf(cds.model.definitions['tourd.Sources'])
    expect(files).toEqual(expect.arrayContaining(['path', 'size']))
    for (const c of ['content', 'base', 'hash', 'baseHash']) expect(files).not.toContain(c)
    expect(columnsOf(cds.model.definitions['review.Reviews'])).not.toContain('diff')
    expect(columnsOf(cds.model.definitions['review.Reviews'])).toContain('error')
    expect(Object.values(TABLES).map((t) => t[0])).not.toContain('tourd.ExtensionTokens')
  })
})

describe('troubleshooting a project', () => {
  let project
  beforeAll(async () => {
    process.env.TOURD_LLM_PROVIDER = 'rules'
    project = (await POST('/odata/v4/tour/Projects', { name: `Diagnose ${Date.now()}` })).data
  })

  it('without AI: a problem report runs the checks of the open project and says what to do', async () => {
    const r = await agent({ text: 'the files are not loading', context: { projectID: project.ID, area: 'files' } })
    expect(r.steps).toEqual([{ tool: 'diagnose_project', args: { project: project.name } }])
    expect(r.reply).toContain('The project has no files')
    expect(r.reply).toContain('Connect the Git repository')
    expect(r.blocks[0]).toMatchObject({ type: 'table', columns: ['State', 'Check', 'What to do'] })
    expect(r.blocks[0].rows[0].actions[0].go).toBe(`p/${project.ID}/settings`)
  })

  it('reads a failed file sync and the repository without its token', async () => {
    const R = cds.entities('review')
    await INSERT.into(R.Connections).entries({ project_ID: project.ID, provider: 'github', url: 'https://github.com/acme/shop', apiBase: 'https://api.github.com', owner: 'acme', repo: 'shop', tokenEnc: 'ENCRYPTED-SECRET', tokenHint: 'wxyz', access: 'token', syncStatus: 'failed', syncText: 'The folder app/sales is not in the branch main', status: 'ok' })
    const tools = createTools({ ask, pageErrors: pageErrorsOf([{ kind: 'error', message: 'Cannot read properties of undefined' }]) })
    const d = await tools.get('diagnose_project').run({ project: project.ID, live: false })
    expect(d.checks.find((c) => c.area === 'sync')).toMatchObject({ state: 'error', title: 'Pulling the files failed', page: 'files' })
    expect(d.checks.find((c) => c.area === 'sync').detail).toContain('app/sales')
    expect(d.checks.find((c) => c.area === 'page')).toMatchObject({ state: 'warn' })
    const data = await tools.get('read_data').run({ table: 'repository', project: project.ID })
    expect(data.count).toBe(1)
    expect(data.rows[0]).toMatchObject({ url: 'https://github.com/acme/shop', syncStatus: 'failed' })
    expect(JSON.stringify(data)).not.toContain('ENCRYPTED-SECRET')
    expect(JSON.stringify(data)).not.toContain('wxyz')
    await expect(tools.get('read_data').run({ table: 'repository', where: { tokenEnc: 'x' } })).rejects.toThrow(/not a column/)
    await expect(tools.get('read_data').run({ table: 'extension_tokens' })).rejects.toThrow(/no table/)
  })

  it('a failed request is seen by the agent afterwards, and the server state is readable', async () => {
    clearErrors()
    const other = (await POST('/odata/v4/tour/Projects', { name: `Diagnose 2 ${Date.now()}` })).data
    await POST('/odata/v4/review/testConnection', { projectID: other.ID }).catch(() => null) // no repository: refused
    const r = await agent({ text: 'show the recent errors', context: { projectID: other.ID } })
    expect(r.blocks[0].type).toBe('table')
    expect(JSON.stringify(r.blocks[0])).toContain('testConnection')
    const h = await agent({ text: 'server health' })
    expect(h.reply).toContain('The server is up')
    expect(h.blocks[0]).toMatchObject({ type: 'card', title: 'QuickDev server' })
  })
})
