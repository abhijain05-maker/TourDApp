// QuickDev Agent: the loop with a fake provider, the rules without AI, and the pieces they share.
import { describe, it, expect } from 'vitest'
import { runTurn, planSchema, normalizeMessages, parseArgs, systemPrompt, resultText } from '../../srv/lib/agent/loop.js'
import { intentOf, projectInText, nextOf, statusText, rulesTurn, repoInText } from '../../srv/lib/agent/rules.js'
import { compact, linkOf } from '../../srv/lib/agent/tools.js'
import { searchDocs } from '../../srv/lib/agent/knowledge.js'

const ROOT = import.meta.dirname + '/../..'

const PROJECTS = [
  { ID: 'p1', name: 'Sales orders' },
  { ID: 'p2', name: 'Travel' },
]

/** A small tool set that records what ran. */
function fakeTools(over = {}) {
  const ran = []
  const list = [
    { name: 'list_projects', kind: 'read', description: 'projects', params: {}, run: async () => (ran.push('list_projects'), PROJECTS) },
    { name: 'project_status', kind: 'read', description: 'status', params: { project: { type: 'string', required: true } }, run: async (a) => (ran.push('project_status:' + a.project), { stage: 'testing' }) },
    { name: 'repository_status', kind: 'read', description: 'repo', params: { project: { type: 'string', required: true } }, run: async () => over.connection ?? { connection: { name: 'org/sales' } } },
    { name: 'search_docs', kind: 'read', description: 'guide', params: { query: { type: 'string', required: true } }, run: async (a) => ({ query: a.query, results: searchDocs(a.query, { root: ROOT }) }) },
    { name: 'pull_files', kind: 'write', description: 'pull', params: { project: { type: 'string', required: true } }, confirm: () => ({ title: 'Pull files from Git', lines: [] }), run: async () => ({}) },
    { name: 'connect_public_repository', kind: 'write', description: 'connect', params: { project: { type: 'string', required: true }, url: { type: 'string', required: true } }, confirm: (a) => ({ title: 'Connect repository', lines: [['Repository', a.url]] }), run: async () => ({}) },
    { name: 'list_pull_requests', kind: 'read', description: 'prs', params: { project: { type: 'string', required: true } }, run: async () => over.pulls ?? [{ number: 7, title: 'Fix login' }, { number: 5, title: 'Add list' }] },
    {
      name: 'start_review',
      kind: 'write',
      description: 'review',
      params: { project: { type: 'string', required: true }, kind: { type: 'string', enum: ['pr', 'commit'], required: true }, number: { type: 'number' } },
      confirm: (a) => ({ title: 'Start code review', lines: [['Review', `#${a.number}`]] }),
      run: async () => ({}),
    },
    { name: 'create_project', kind: 'write', description: 'new', params: { name: { type: 'string', required: true }, repoUrl: { type: 'string' }, packs: { type: 'string' } }, confirm: (a) => ({ title: 'Create project', lines: [['Name', a.name]] }), run: async () => ({}) },
    { name: 'open_page', kind: 'ui', description: 'open', params: { area: { type: 'string', required: true }, project: { type: 'string' } }, run: async (a) => ({ type: 'go', hash: `p/${a.project}/${a.area}` }) },
    { name: 'connect_repository', kind: 'ui', description: 'connect', params: { project: { type: 'string', required: true } }, run: async (a) => ({ type: 'go', hash: `p/${a.project}/settings` }) },
  ]
  const by = Object.fromEntries(list.map((t) => [t.name, t]))
  return {
    ran,
    list,
    get: (n) => by[n] ?? null,
    projects: async () => PROJECTS,
    project: async (ref) => PROJECTS.find((p) => p.ID === ref || p.name === ref) ?? { ID: ref, name: ref },
    check: (tool, args) => {
      for (const [k, p] of Object.entries(tool.params)) {
        if (p.required && (args[k] === undefined || args[k] === '')) throw new Error(`${tool.name} needs "${k}"`)
        if (args[k] !== undefined && p.enum && !p.enum.includes(args[k])) throw new Error(`bad ${k}`)
      }
      return { ...args }
    },
  }
}

/** A provider that answers with the plans given, one per call, and records what it was sent. */
function fakeProvider(plans) {
  const seen = []
  return {
    seen,
    complete: async (req) => {
      seen.push(req)
      const p = plans.shift()
      if (!p) throw new Error('no more plans')
      return { text: typeof p === 'string' ? p : JSON.stringify(p) }
    },
  }
}

const call = (tool, args = {}) => ({ tool, args: JSON.stringify(args) })

describe('agent loop', () => {
  it('reads with tools, then answers with what it read', async () => {
    const tools = fakeTools()
    const ai = fakeProvider([
      { reply: '', options: [], calls: [call('project_status', { project: 'Travel' })] },
      { reply: 'Travel is in testing.', options: ['Open Travel'], calls: [] },
    ])
    const r = await runTurn({ complete: ai.complete, tools, history: [{ role: 'user', content: 'how is Travel?' }], context: {} })
    expect(r.reply).toBe('Travel is in testing.')
    expect(r.options).toEqual(['Open Travel'])
    expect(r.pending).toBeNull()
    expect(tools.ran).toEqual(['project_status:Travel'])
    expect(r.steps).toEqual([{ tool: 'project_status', args: { project: 'Travel' } }])
    // the second call saw the tool result
    expect(ai.seen[1].messages.at(-1).content).toContain('[tool results]')
    expect(ai.seen[1].messages.at(-1).content).toContain('testing')
  })

  it('stops at a write tool and asks the user to confirm it', async () => {
    const tools = fakeTools()
    const ai = fakeProvider([{ reply: 'Ready to review #7.', options: [], calls: [call('start_review', { project: 'Sales orders', kind: 'pr', number: 7 })] }])
    const r = await runTurn({ complete: ai.complete, tools, history: [{ role: 'user', content: 'review PR 7 of sales orders' }], context: {} })
    expect(r.pending).toMatchObject({ tool: 'start_review', args: { project: 'Sales orders', kind: 'pr', number: 7 }, card: { title: 'Start code review' } })
    expect(r.reply).toBe('Ready to review #7.')
    expect(r.history.at(-1).content).toContain('waiting for the user to confirm start_review')
    expect(ai.seen).toHaveLength(1)
  })

  it('gives tool errors back to the model so it can fix the call', async () => {
    const tools = fakeTools()
    const ai = fakeProvider([
      { reply: '', options: [], calls: [call('start_review', { kind: 'pr', number: 7 })] },
      { reply: 'Which project?', options: ['Sales orders', 'Travel'], calls: [] },
    ])
    const r = await runTurn({ complete: ai.complete, tools, history: [{ role: 'user', content: 'review PR 7' }], context: {} })
    expect(ai.seen[1].messages.at(-1).content).toContain('start_review needs \\"project\\"')
    expect(r.pending).toBeNull()
    expect(r.options).toEqual(['Sales orders', 'Travel'])
  })

  it('hands browser actions to the client and ends the turn', async () => {
    const tools = fakeTools()
    const ai = fakeProvider([{ reply: 'Here are the test cases.', options: [], calls: [call('open_page', { project: 'p2', area: 'testing' })] }])
    const r = await runTurn({ complete: ai.complete, tools, history: [{ role: 'user', content: 'open tests' }], context: {} })
    expect(r.ui).toEqual([{ type: 'go', hash: 'p/p2/testing' }])
    expect(r.reply).toBe('Here are the test cases.')
    expect(ai.seen).toHaveLength(1)
  })

  it('takes a plain text answer as the reply, and unknown tools as an error', async () => {
    const tools = fakeTools()
    const ai = fakeProvider([{ reply: '', options: [], calls: [{ tool: 'drop_database', args: '{}' }] }, 'Sorry, I cannot do that.'])
    const r = await runTurn({ complete: ai.complete, tools, history: [{ role: 'user', content: 'x' }], context: {} })
    expect(ai.seen[1].messages.at(-1).content).toContain('There is no such tool')
    expect(r.reply).toBe('Sorry, I cannot do that.')
  })

  it('stops after the most steps', async () => {
    const tools = fakeTools()
    const plans = Array.from({ length: 10 }, () => ({ reply: '', options: [], calls: [call('list_projects')] }))
    const ai = fakeProvider(plans)
    const r = await runTurn({ complete: ai.complete, tools, history: [{ role: 'user', content: 'x' }], context: {}, maxSteps: 3 })
    expect(ai.seen).toHaveLength(3)
    expect(r.reply).toMatch(/stopped/)
  })

  it('tells the model the open project, the projects and the tools', () => {
    const s = systemPrompt({ tools: fakeTools().list, context: { projectID: 'p2', area: 'testing', section: 'cases' }, projects: PROJECTS, providerLabel: 'Google Gemini' })
    expect(s).toContain('QuickDev Agent')
    expect(s).toContain('testing › cases of project "Travel" (ID p2)')
    expect(s).toContain('"Sales orders" (ID p1)')
    expect(s).toContain('- start_review(project: string, kind: pr|commit, number?: number)')
    expect(s).toMatch(/Never ask for or accept a token/)
  })

  it('plan schema is strict: every object lists all its properties as required, no extra ones', () => {
    const walk = (node) => {
      if (node.type === 'object') {
        expect(node.additionalProperties).toBe(false)
        expect([...node.required].sort()).toEqual(Object.keys(node.properties).sort())
        Object.values(node.properties).forEach(walk)
      }
      if (node.type === 'array') walk(node.items)
    }
    walk(planSchema(['a', 'b'], ['a']))
    expect(planSchema(['a', 'b']).properties.calls.items.properties.tool.enum).toEqual(['a', 'b'])
    expect(planSchema(['a', 'b'], ['a']).properties.show.items.enum).toEqual(['a'])
  })

  it('shows the results the model names as tables, with buttons for the next step', async () => {
    const tools = fakeTools()
    const ai = fakeProvider([
      { reply: '', options: [], show: [], calls: [call('list_pull_requests', { project: 'Travel' })] },
      { reply: 'Two pull requests are open; #7 is the newest.', options: [], show: ['list_pull_requests', 'nonsense'], calls: [] },
    ])
    const r = await runTurn({ complete: ai.complete, tools, history: [{ role: 'user', content: 'open PRs of Travel?' }], context: {} })
    expect(r.blocks).toHaveLength(1)
    expect(r.blocks[0]).toMatchObject({ type: 'table', title: 'Pull requests of Travel', columns: ['#', 'Title', 'Author', 'Branch'] })
    expect(r.blocks[0].rows[0].actions[0]).toEqual({ label: 'Review', ask: 'Review pull request #7 of Travel', primary: true })
    // only tools with a view can be shown
    expect(ai.seen[0].schema.properties.show.items.enum).toEqual(['list_projects', 'project_status', 'repository_status', 'search_docs', 'list_pull_requests'])
  })

  it('normalizes messages: alternating, from the user, the newest kept', () => {
    const m = normalizeMessages([
      { role: 'assistant', content: 'hi' },
      { role: 'user', content: 'a' },
      { role: 'user', content: 'b' },
      { role: 'assistant', content: 'c' },
      { role: 'user', content: '' },
      null,
    ])
    expect(m).toEqual([
      { role: 'user', content: 'a\n\nb' },
      { role: 'assistant', content: 'c' },
    ])
    const long = Array.from({ length: 50 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: String(i) }))
    expect(normalizeMessages(long).length).toBeLessThanOrEqual(30)
    expect(normalizeMessages(long)[0].role).toBe('user')
  })

  it('parses arguments leniently and cuts long results', () => {
    expect(parseArgs('{"a":1}')).toEqual({ a: 1 })
    expect(parseArgs('nonsense')).toEqual({})
    expect(parseArgs('[1]')).toEqual({})
    expect(parseArgs({ b: 2 })).toEqual({ b: 2 })
    expect(resultText([{ x: 'y'.repeat(10000) }]).length).toBeLessThan(7100)
  })
})

describe('agent tools helpers', () => {
  it('compact drops bulky fields and shortens lists and texts', () => {
    const c = compact({ code: 'RV-001', patch: 'diff…', title: 't'.repeat(500), list: Array.from({ length: 20 }, (_, i) => i), empty: '', none: null })
    expect(c.code).toBe('RV-001')
    expect(c.patch).toBeUndefined()
    expect(c.title.length).toBeLessThan(410)
    expect(c.list).toHaveLength(16)
    expect(c.list.at(-1)).toBe('… and 5 more')
    expect('empty' in c || 'none' in c).toBe(false)
  })

  it('links match the shell (Areas.js)', () => {
    expect(linkOf('p1', 'testing', 'cases')).toBe('p/p1/test?tab=cases')
    expect(linkOf('p1', 'testing', 'scripts')).toBe('p/p1/test/scripts')
    expect(linkOf('p1', 'review', 'rules')).toBe('p/p1/settings/guidelines')
    expect(linkOf('p1', 'settings', 'guidelines')).toBe('p/p1/settings/guidelines')
    expect(linkOf('p1', 'golive', 'runbook')).toBe('p/p1/golive?tab=runbook')
    expect(linkOf('p1', 'overview')).toBe('p/p1')
    expect(linkOf('p1', 'design', 'nonsense')).toBe('p/p1/design')
    expect(linkOf(null, 'home')).toBe('')
    expect(linkOf('p1', 'nowhere')).toBeNull()
  })
})

describe('agent without AI', () => {
  it('understands the common requests', () => {
    expect(intentOf('Review pull request 12')).toMatchObject({ intent: 'review', number: 12 })
    expect(intentOf('review my latest PR')).toMatchObject({ intent: 'review', number: null, latest: true })
    expect(intentOf('review my PR')).toMatchObject({ intent: 'review', latest: false })
    expect(intentOf('please review commit 3fa9c21')).toMatchObject({ intent: 'review', sha: '3fa9c21' })
    expect(intentOf('Create a project called Sales orders')).toEqual({ intent: 'createProject', name: 'Sales orders', repo: null })
    expect(intentOf('new project "Travel app"')).toEqual({ intent: 'createProject', name: 'Travel app', repo: null })
    expect(intentOf('create a project from github.com/acme/open-shop')).toMatchObject({ intent: 'createProject', name: 'open-shop', repo: { url: 'https://github.com/acme/open-shop' } })
    expect(intentOf('create a project called Shop from https://github.com/acme/shop.git')).toMatchObject({ name: 'Shop', repo: { url: 'https://github.com/acme/shop' } })
    expect(intentOf('pull the files from git')).toEqual({ intent: 'pullFiles' })
    expect(intentOf('sync the code of Travel')).toEqual({ intent: 'pullFiles' })
    expect(intentOf('review pull request 3')).toMatchObject({ intent: 'review' })
    expect(intentOf('copy the rules from Travel')).toEqual({ intent: 'copyRules' })
    expect(intentOf('How do I connect a private repository?')).toEqual({ intent: 'docs' })
    expect(intentOf('how are my projects')).toEqual({ intent: 'status' })
    expect(intentOf('Where do my projects stand?')).toEqual({ intent: 'status' })
    expect(intentOf('what should I do next')).toEqual({ intent: 'status' })
    expect(intentOf('scan readiness of Travel')).toEqual({ intent: 'scan' })
    expect(intentOf('create cutover plan for Travel')).toMatchObject({ intent: 'cutover' })
    expect(intentOf('create a test run')).toMatchObject({ intent: 'testRun' })
    expect(intentOf('open the test cases')).toEqual({ intent: 'open', area: 'testing', section: 'cases' })
    expect(intentOf('Open checklist of Travel')).toEqual({ intent: 'open', area: 'golive', section: 'checklist' })
    expect(intentOf('Open the recorder')).toEqual({ intent: 'recorder' })
    expect(intentOf('Connect repository of Travel')).toEqual({ intent: 'connect', repo: null })
    expect(intentOf('use https://dev.azure.com/acme/Sales/_git/orders')).toMatchObject({ intent: 'connect', repo: { name: 'orders' } })
    expect(intentOf('add security rule pack')).toEqual({ intent: 'pack', pack: 'security' })
    expect(intentOf('hello')).toEqual({ intent: 'help' })
    expect(intentOf('banana')).toEqual({ intent: 'unknown' })
  })

  it('finds the project named in the text (the longest name wins)', () => {
    const list = [{ ID: '1', name: 'Sales' }, { ID: '2', name: 'Sales orders' }]
    expect(projectInText('status of sales orders please', list).ID).toBe('2')
    expect(projectInText('status of sales', list).ID).toBe('1')
    expect(projectInText('nothing here', list)).toBeNull()
  })

  const row = (over = {}) => ({
    name: 'Travel',
    stage: 'testing',
    health: 'good',
    design: { files: 10, recordings: 1, tours: 1, help: 0 },
    testing: { cases: 0, runs: 0, passRate: 0, coveragePct: 0, failing: 0 },
    review: { connected: false, reviews: 0, repo: '' },
    golive: { readiness: { total: 0, percent: 0, open: 0, broken: 0 }, plans: 0 },
    ...over,
  })

  it('suggests the next step of a project', () => {
    expect(nextOf(row({ design: { files: 0, recordings: 0, tours: 0, help: 0 } })).text).toMatch(/connect the Git repository/)
    expect(nextOf(row({ design: { files: 0 }, review: { connected: true } })).text).toMatch(/pull the app’s files/)
    expect(nextOf(row()).text).toMatch(/test cases/)
    expect(nextOf(row({ testing: { cases: 3 } })).text).toMatch(/Git repository/)
    expect(statusText(row())).toContain('**Travel**')
  })

  it('asks for the project, then for the pull request, then shows the confirm card', async () => {
    const tools = fakeTools()
    const a = await rulesTurn({ tools, text: 'review my PR', context: {} })
    expect(a.options).toEqual(['Sales orders', 'Travel'])
    expect(a.expect.kind).toBe('pickProject')
    const b = await rulesTurn({ tools, text: 'Travel', context: {}, expect: a.expect })
    expect(b.expect.kind).toBe('pickPr')
    // the pull requests are a table with a Review button on each row
    expect(b.blocks[0].rows.map((x) => x.actions[0].ask)).toEqual(['Review pull request #7 of Travel', 'Review pull request #5 of Travel'])
    const c = await rulesTurn({ tools, text: '#5', context: {}, expect: b.expect })
    expect(c.pending).toMatchObject({ tool: 'start_review', args: { project: 'p2', kind: 'pr', number: 5 } })
  })

  it('takes the open project, and the latest PR when the user says so', async () => {
    const r = await rulesTurn({ tools: fakeTools(), text: 'review the latest pull request', context: { projectID: 'p1' } })
    expect(r.pending).toMatchObject({ tool: 'start_review', args: { project: 'p1', number: 7 } })
  })

  it('lists all projects while one is open (the status of the open one is a card: e2e)', async () => {
    const list = await rulesTurn({ tools: fakeTools(), text: 'List my projects', context: { projectID: 'p1' } })
    expect(list.blocks[0]).toMatchObject({ type: 'table', columns: ['Project', 'Stage', 'Health'] })
    expect(list.blocks[0].rows.map((r) => r.cells[0].text)).toEqual(['Sales orders', 'Travel'])
  })

  it('sends the user to the settings when no repository is connected (never asks for a token)', async () => {
    const r = await rulesTurn({ tools: fakeTools({ connection: { connection: null } }), text: 'review PR 3 of Travel', context: {} })
    expect(r.pending).toBeNull()
    expect(r.ui).toEqual([{ type: 'go', hash: 'p/p2/settings' }])
    expect(r.reply).toMatch(/no Git repository/)
  })

  it('asks the name of a new project and creates it after confirmation', async () => {
    const tools = fakeTools()
    const a = await rulesTurn({ tools, text: 'create a new project', context: {} })
    expect(a.expect).toEqual({ kind: 'projectName' })
    const b = await rulesTurn({ tools, text: 'Billing', context: {}, expect: a.expect })
    // then where its code is
    expect(b.expect).toEqual({ kind: 'projectRepo', name: 'Billing' })
    const c = await rulesTurn({ tools, text: 'https://github.com/acme/billing', context: {}, expect: b.expect })
    expect(c.pending).toMatchObject({ tool: 'create_project', args: { name: 'Billing', repoUrl: 'https://github.com/acme/billing', packs: 'security' }, card: { title: 'Create project' } })
    const later = await rulesTurn({ tools, text: 'later', context: {}, expect: b.expect })
    expect(later.pending).toMatchObject({ tool: 'create_project', args: { name: 'Billing' } })
    expect(later.pending.args.repoUrl).toBeUndefined()
  })

  it('pulls files, or connects a public repository first; never takes a token', async () => {
    const a = await rulesTurn({ tools: fakeTools(), text: 'pull the files of Travel', context: {} })
    expect(a.pending).toMatchObject({ tool: 'pull_files', args: { project: 'p2' } })
    const b = await rulesTurn({ tools: fakeTools({ connection: { connection: null } }), text: 'pull the files of Travel', context: {} })
    expect(b.ui).toEqual([{ type: 'go', hash: 'p/p2/settings' }])
    const c = await rulesTurn({ tools: fakeTools(), text: 'github.com/acme/travel', context: {}, expect: b.expect })
    expect(c.pending).toMatchObject({ tool: 'connect_public_repository', args: { project: 'p2', url: 'https://github.com/acme/travel' } })
  })

  it('answers how-to questions from the QuickDev guide', async () => {
    const r = await rulesTurn({ tools: fakeTools(), text: 'How do I connect a private repository?', context: {} })
    expect(r.reply).toMatch(/token/i)
    expect(r.steps).toEqual([{ tool: 'search_docs', args: { query: 'How do I connect a private repository?' } }])
    expect(repoInText('see https://github.com/acme/x).')).toEqual({ url: 'https://github.com/acme/x', name: 'x' })
  })
})
