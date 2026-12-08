// The QuickDev guide (docs/knowledge), the agent's document grounding: it must describe every page and every agent tool,
// so a new feature is not done until the guide knows it, and the search must find the right section.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { SECTIONS } from '../../srv/lib/agent/tools.js'
import { loadKnowledge, searchDocs, sectionsOf, words } from '../../srv/lib/agent/knowledge.js'

const ROOT = join(import.meta.dirname, '..', '..')
const DIR = join(ROOT, 'docs', 'knowledge')
const guide = readdirSync(DIR)
  .filter((f) => f.endsWith('.md'))
  .flatMap((f) => sectionsOf(readFileSync(join(DIR, f), 'utf8'), f))

describe('the QuickDev guide', () => {
  it('has a section for every page of QuickDev', () => {
    const pages = new Set(guide.map((s) => s.page).filter(Boolean))
    const wanted = ['home']
    for (const [area, sections] of Object.entries(SECTIONS)) {
      wanted.push(area)
      for (const s of Object.keys(sections)) if (s) wanted.push(`${area}.${s}`)
    }
    // an area whose sections are all described is described
    const missing = wanted.filter((p) => !pages.has(p) && !(Object.keys(SECTIONS[p] ?? {}).some((s) => s && pages.has(`${p}.${s}`))))
    expect(missing, 'pages without a section in docs/knowledge (add one with "Page: area.section")').toEqual([])
  })

  it('links only to pages that exist', () => {
    const known = new Set(['home', ...Object.keys(SECTIONS), ...Object.entries(SECTIONS).flatMap(([a, s]) => Object.keys(s).filter(Boolean).map((x) => `${a}.${x}`))])
    expect(guide.filter((s) => s.page && !known.has(s.page)).map((s) => `${s.heading}: ${s.page}`)).toEqual([])
  })

  it('lists every tool of the agent', () => {
    const source = ['tools.js', 'diagnose.js', 'work-tools.js'].map((f) => readFileSync(join(ROOT, 'srv', 'lib', 'agent', f), 'utf8')).join('\n')
    const tools = [...source.matchAll(/name: '([a-z_]+)',\s*\n?\s*kind: '(read|write|ui)'/g)].map((m) => m[1])
    expect(tools.length).toBeGreaterThan(25)
    const agentDoc = readFileSync(join(DIR, '09-agent.md'), 'utf8')
    expect(tools.filter((t) => !new RegExp(`\\b${t}\\b`).test(agentDoc)), 'tools missing in docs/knowledge/09-agent.md').toEqual([])
  })

  it('finds the right section', () => {
    const top = (q) => searchDocs(q, { root: ROOT })[0]
    expect(top('connect a private repository with a token')).toMatchObject({ page: 'settings' })
    expect(top('pull the files again from git')).toMatchObject({ title: 'Pull the files from Git', page: 'files' })
    expect(top('commit and push my changes to git')).toMatchObject({ title: 'Commit and push to Git', page: 'files' })
    expect(top('switch to another branch').title).toMatch(/branch/i)
    expect(top('ask ai about a cutover task')).toMatchObject({ title: 'Ask AI: add something from the page to the chat' })
    expect(top('The token may read but not write')).toMatchObject({ title: 'Pushing to Git does not work' })
    expect(top('copy guidelines of another client project')).toMatchObject({ title: 'Copy from another project', page: 'settings.guidelines' })
    expect(top('github rate limit')).toMatchObject({ title: 'GitHub rate limit' })
    expect(top('runbook tasks per phase owner rollback')).toMatchObject({ page: 'golive.runbook' })
    expect(top('pair the browser extension recorder')).toMatchObject({ page: 'design.recordings' })
    expect(searchDocs('the and of', { root: ROOT })).toEqual([])
    // the benefits, for presentations (docs/knowledge/11-value.md)
    expect(top('why should we use QuickDev, what is its value')).toMatchObject({ title: 'The benefits of QuickDev: why use it, its value in short' })
    expect(top('benefits for management')).toMatchObject({ title: 'Benefits for management and project leads' })
    expect(top('what do I tell the client about security and AI')).toMatchObject({ page: 'settings' })
    expect(top('how to present QuickDev demo')).toMatchObject({ title: 'How to present QuickDev: a demo flow' })
    expect(top('benefits of code review')).toMatchObject({ page: 'review' })
    expect(top('short pitch for QuickDev')).toMatchObject({ title: 'QuickDev in one minute: the pitch' })
    expect(top('we already have a code quality tool')).toMatchObject({ title: 'Common objections and answers' })
    expect(top('how to start a pilot')).toMatchObject({ title: 'How to start: a pilot project' })
    expect(top('write a technical specification from a functional specification')).toMatchObject({ title: 'TechGen: write a technical specification (TS) from a functional specification (FS)' })
    expect(top('what does SAP provide and which gaps do we close in the SDLC')).toMatchObject({ title: 'QuickDev Journey: SAP tools, the gaps and what we close' })
    // troubleshooting (docs/knowledge/12-troubleshooting.md): the error text finds its section
    expect(top('The stored token cannot be read (was REVIEW_SECRET_KEY changed?)')).toMatchObject({ title: 'The stored token cannot be read' })
    expect(top('Gemini rate limit or quota reached')).toMatchObject({ title: 'The AI does not work or is slow' })
    expect(top('This browser extension is not paired with TourD, or its token was revoked')).toMatchObject({ title: 'The browser extension (recorder) is not connected' })
    expect(top('No requirements or test cases found: the first row must hold the column names')).toMatchObject({ page: 'testing.requirements' })
    expect(top('the tour does not show in my app')).toMatchObject({ title: 'The tour or the help does not show in the app' })
  })

  it('also finds the help topics of the apps', () => {
    const index = loadKnowledge(ROOT)
    expect(index.docs.some((d) => d.kind === 'help')).toBe(true)
    expect(index.docs.filter((d) => d.kind === 'guide').length).toBe(guide.length)
  })

  it('stems words roughly and drops stop words', () => {
    expect(words('How do I pull the reviews?')).toEqual(['pull', 'review'])
    expect(words('Pulling branches')).toEqual(['pull', 'branch'])
  })
})
