// QuickDev Agent through the service: without AI (rules), with a fake AI provider (a turn in the background), the
// confirmation of a change, and what is refused.
import cds from '@sap/cds'
import { describe, it, expect, afterEach } from 'vitest'
import { registerProvider } from '../../srv/lib/llm/provider.js'

const { GET, POST } = cds.test(import.meta.dirname + '/../..')
const Q = '/odata/v4/quickdev'
const fails = (p) =>
  p.then(
    (r) => ({ status: r.status, message: 'unexpected success' }),
    (e) => ({ status: e.response?.status, message: e.response?.data?.error?.message ?? e.message }),
  )
const agent = async (input) => JSON.parse((await POST(`${Q}/agent`, { input: JSON.stringify(input) })).data.value)
const confirm = async (input) => JSON.parse((await POST(`${Q}/agentConfirm`, { input: JSON.stringify(input) })).data.value)
const status = async (job) => JSON.parse((await GET(`${Q}/agentStatus(job='${job}')`)).data.value)

async function waitFor(job) {
  for (let i = 0; i < 100; i++) {
    const s = await status(job)
    if (s.status !== 'running') return s
    await new Promise((r) => setTimeout(r, 30))
  }
  throw new Error('the job did not end')
}

// a provider that answers with the plans of the test, one per call
const plans = []
const seen = []
registerProvider({
  id: 'fake-agent',
  label: 'Fake AI',
  isConfigured: () => true,
  defaultModel: () => 'fake-1',
  async complete(req) {
    seen.push(req)
    const p = plans.shift()
    if (p instanceof Error) throw p
    return { text: JSON.stringify(p ?? { reply: 'nothing left', options: [], calls: [] }) }
  },
})

const before = process.env.TOURD_LLM_PROVIDER
afterEach(() => {
  if (before === undefined) delete process.env.TOURD_LLM_PROVIDER
  else process.env.TOURD_LLM_PROVIDER = before
  plans.length = 0
  seen.length = 0
})

describe('QuickDev Agent without AI', () => {
  it('proposes a new project, asks where its code is, and creates it with its guidelines once confirmed', async () => {
    process.env.TOURD_LLM_PROVIDER = 'rules'
    const r = await agent({ text: 'create a project called Agent Shop' })
    expect(r.ai.ai).toBe(false)
    expect(r.expect).toEqual({ kind: 'projectRepo', name: 'Agent Shop' })
    const r2 = await agent({ text: 'later', expect: r.expect })
    expect(r2.pending).toMatchObject({ tool: 'create_project', args: { name: 'Agent Shop', packs: 'security' }, card: { title: 'Create project' } })
    expect(r2.pending.card.lines).toContainEqual(['Guidelines', 'rule packs security'])
    const done = await confirm({ call: { tool: r2.pending.tool, args: r2.pending.args }, history: [] })
    expect(done.reply).toContain('Agent Shop')
    expect(done.refresh).toBe(true)
    expect(done.ui[0].hash).toMatch(/^p\/[0-9a-f-]{36}$/)
    expect(done.options).toContain('Connect repository of Agent Shop')
    const { data } = await GET(`/odata/v4/tour/Projects?$filter=name eq 'Agent Shop'`)
    expect(data.value).toHaveLength(1)
    // the rule pack is the project's own
    const rules = JSON.parse((await GET(`/odata/v4/review/listRules(projectID=${data.value[0].ID})`)).data.value)
    expect(rules.length).toBeGreaterThan(3)
  })

  it('answers where the projects stand', async () => {
    process.env.TOURD_LLM_PROVIDER = 'rules'
    const r = await agent({ text: 'where do my projects stand?' })
    expect(r.reply).toMatch(/project/)
    // the projects are a table
    expect(r.blocks[0]).toMatchObject({ type: 'table', columns: ['Project', 'Stage', 'Health'] })
    expect(r.blocks[0].rows.map((x) => x.cells[0].text)).toContain('Agent Shop')
  })

  it('answers a how-to question from the QuickDev guide', async () => {
    process.env.TOURD_LLM_PROVIDER = 'rules'
    const r = await agent({ text: 'how do I copy guidelines from another project?' })
    expect(r.reply).toMatch(/Copy from project/)
    expect(r.steps[0].tool).toBe('search_docs')
  })

  it('sends the user to the settings to connect a repository (no token in the chat)', async () => {
    process.env.TOURD_LLM_PROVIDER = 'rules'
    const r = await agent({ text: 'review pull request 3 of Agent Shop' })
    expect(r.pending).toBeNull()
    expect(r.ui[0].hash).toMatch(/\/settings$/)
  })

  it('confirms only changes, and refuses an empty question', async () => {
    expect((await fails(POST(`${Q}/agentConfirm`, { input: JSON.stringify({ call: { tool: 'list_projects', args: {} } }) }))).status).toBe(400)
    expect((await fails(POST(`${Q}/agentConfirm`, { input: JSON.stringify({ call: { tool: 'drop_everything', args: {} } }) }))).status).toBe(400)
    expect((await fails(POST(`${Q}/agent`, { input: JSON.stringify({ text: '  ' }) }))).status).toBe(400)
  })

  it('reports a change that fails instead of throwing', async () => {
    const r = await confirm({ call: { tool: 'create_test_run', args: { project: 'Agent Shop', name: 'Smoke' } }, history: [] })
    expect(r.failed).toBe(true)
    expect(r.reply).toMatch(/no test case/)
  })
})

describe('QuickDev Agent with AI (a turn in the background)', () => {
  it('runs the plan of the model: reads, then answers', async () => {
    process.env.TOURD_LLM_PROVIDER = 'fake-agent'
    plans.push(
      { reply: '', options: [], calls: [{ tool: 'list_projects', args: '{}' }] },
      { reply: 'Agent Shop is new.', options: ['Open Agent Shop'], calls: [] },
    )
    const start = await agent({ text: 'how are my projects?', context: { area: 'home' } })
    expect(start.job).toBeTruthy()
    expect(start.ai).toMatchObject({ id: 'fake-agent', ai: true })
    const s = await waitFor(start.job)
    expect(s.status).toBe('done')
    expect(s.steps.map((x) => x.tool)).toEqual(['list_projects'])
    expect(s.result.reply).toBe('Agent Shop is new.')
    expect(s.result.options).toEqual(['Open Agent Shop'])
    // the model was told about QuickDev, the tools and the projects, and got the tool result back
    expect(seen[0].system).toContain('QuickDev Agent')
    expect(seen[0].system).toContain('"Agent Shop"')
    expect(seen[0].schema.required).toContain('show')
    expect(seen[0].thinking).toBe('low')
    expect(seen[1].messages.at(-1).content).toContain('[tool results]')
    expect(seen[1].messages.at(-1).content).toContain('Agent Shop')
  })

  it('stops at a change and waits for the confirmation', async () => {
    process.env.TOURD_LLM_PROVIDER = 'fake-agent'
    plans.push({ reply: 'Shall be done.', options: [], calls: [{ tool: 'create_cutover_plan', args: JSON.stringify({ project: 'Agent Shop', name: 'Go-live rehearsal' }) }] })
    const s = await waitFor((await agent({ text: 'plan the cutover of Agent Shop' })).job)
    expect(s.result.pending).toMatchObject({ tool: 'create_cutover_plan', card: { title: 'Create cutover plan' } })
    expect(s.result.history.at(-1).content).toContain('waiting for the user to confirm create_cutover_plan')
  })

  it('answers with the rules when the provider fails', async () => {
    process.env.TOURD_LLM_PROVIDER = 'fake-agent'
    plans.push(new Error('quota reached'))
    const s = await waitFor((await agent({ text: 'where do my projects stand?' })).job)
    expect(s.status).toBe('done')
    expect(s.result.reply).toMatch(/Fake AI did not answer \(quota reached\)/)
    expect(s.result.blocks[0].rows.map((x) => x.cells[0].text)).toContain('Agent Shop')
  })

  it('stops a turn, and forgets unknown ones', async () => {
    process.env.TOURD_LLM_PROVIDER = 'fake-agent'
    const start = await agent({ text: 'hello' })
    await POST(`${Q}/agentStop`, { job: start.job })
    expect((await waitFor(start.job)).status).toMatch(/stopped|done/)
    expect((await fails(GET(`${Q}/agentStatus(job='nope')`))).status).toBe(404)
  })
})
