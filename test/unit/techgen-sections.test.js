import { describe, it, expect, afterAll } from 'vitest'
import { getProvider, registerProvider } from '../../srv/lib/llm/provider.js'
import { splitSections, joinSections, applyChanges, missingSections, addMissing, oneTitle } from '../../srv/lib/techgen/sections.js'
import { writeSpec, changeSpec, sectionsToShow, buildChangePrompt } from '../../srv/lib/techgen/generate.js'

const DOC = '<h1>Orders</h1><h2>Purpose</h2><p>Why we do it.</p><h2>Design</h2><p>Overview text.</p><h3>Data Model</h3><table><tbody><tr><td>ID</td></tr></tbody></table><h3>Services</h3><p>One service.</p><h2>Testing</h2><p>Unit tests.</p>'
const titles = (html) => splitSections(html).map((p) => `${p.level} ${p.title}`)

describe('sections of a specification', () => {
  it('splits and joins without changing anything; headings in code or tables do not count', () => {
    expect(joinSections(splitSections(DOC))).toBe(DOC)
    expect(titles('<p>Intro</p><h2>A &amp; B</h2><table><tr><td><h3>x</h3></td></tr></table>')).toEqual(['0 ', '2 A & B'])
    expect(titles('<section><h2>A</h2><div>one</div><div>two</div></section><section><h2>B</h2></section>')).toEqual(['2 A', '2 B'])
    expect(titles(oneTitle('<h1>T</h1><h2>A</h2><h1>B</h1>'))).toEqual(['1 T', '2 A', '2 B'])
  })

  it('replaces one section and leaves the rest byte by byte', () => {
    const r = applyChanges(DOC, [{ action: 'replace', section: 'S3', html: '<h1>Design</h1><p>New text.</p>' }])
    expect(r).toMatchObject({ html: DOC.replace('Overview text.', 'New text.'), changed: ['Design'], added: [], removed: [] })
    // without its heading; and an empty answer does not empty the section
    expect(applyChanges(DOC, [{ action: 'replace', section: '[S6]', html: '<p>More tests.</p>' }]).html).toBe(DOC.replace('Unit tests.', 'More tests.'))
    expect(applyChanges(DOC, [{ action: 'replace', section: 'S6', html: '' }, { action: 'replace', section: 'S99', html: '<p>x</p>' }, null]).html).toBe(DOC)
  })

  it('does not double subsections that come with their chapter', () => {
    const r = applyChanges(DOC, [{ action: 'replace', section: 'S3', html: '<h2>Design</h2><p>Overview text.</p><h3>Services</h3><p>Two services.</p><h3>Events</h3><p>One event.</p><h2>Testing</h2><p>Not asked.</p>' }])
    expect(titles(r.html)).toEqual(['1 Orders', '2 Purpose', '2 Design', '3 Data Model', '3 Services', '3 Events', '2 Testing'])
    expect(r.html).toContain('<td>ID</td>')
    expect(r.html).toContain('Unit tests.')
    expect(r).toMatchObject({ changed: ['Services'], added: ['Events'] })
  })

  it('adds behind a whole chapter in the given order, and deletes with subsections', () => {
    const r = applyChanges(DOC, [
      { action: 'add', after: 'S3', html: '<h1>Security</h1><p>Roles.</p>' },
      { action: 'add', after: 'S3', html: '<h2>Jobs</h2><p>Nightly.</p>' },
      { action: 'add', html: '<h2>Open Points</h2><p>None.</p>' },
    ])
    expect(titles(r.html)).toEqual(['1 Orders', '2 Purpose', '2 Design', '3 Data Model', '3 Services', '2 Security', '2 Jobs', '2 Testing', '2 Open Points'])
    const d = applyChanges(DOC, [{ action: 'delete', section: 'S3' }, { action: 'delete', section: 'S1' }])
    expect(titles(d.html)).toEqual(['1 Orders', '2 Purpose', '2 Testing'])
    expect(d.removed).toEqual(['Design', 'Data Model', 'Services'])
    expect(applyChanges('<p>Intro</p><h2>A</h2>', [{ action: 'delete', section: 'S1' }]).html).toBe('<h2>A</h2>')
  })

  it('finds the sections of the template that are missing and puts them in their place', () => {
    const sections = [['Purpose', 1], ['Scope', 1], ['Design', 1], ['Data Model', 2], ['Security & Roles', 2], ['Testing', 1], ['Purpose', 2]].map(([title, level]) => ({ title, level }))
    expect(missingSections(DOC, sections).map((s) => s.title)).toEqual(['Scope', 'Security & Roles', 'Purpose'])
    const r = addMissing(DOC, sections, new Map([['scope', '<h2>Scope</h2><p>Web orders.</p><h2>Out of scope</h2><p>Returns.</p>']]))
    expect(titles(r.html)).toEqual(['1 Orders', '2 Purpose', '2 Scope', '3 Out of scope', '2 Design', '3 Data Model', '3 Security & Roles', '3 Services', '2 Testing', '3 Purpose'])
    expect(r.html).toContain('<h2>Scope</h2><p>Web orders.</p>')
    expect(r.open).toEqual(['Security & Roles', 'Purpose'])
    expect(missingSections(r.html, sections)).toEqual([])
  })
})

describe('asking the AI', () => {
  const original = getProvider('gemini')
  const calls = []
  let answers = []
  registerProvider({ id: 'gemini', label: 'Gemini', isConfigured: () => true, defaultModel: () => 'm', complete: async (r) => (calls.push(r), { text: JSON.stringify(answers.shift()), usage: { inputTokens: 10, outputTokens: 2 } }) })
  afterAll(() => registerProvider(original))
  const call = { ai: { id: 'gemini', label: 'Gemini', model: 'm' }, retryDelayMs: 1 }
  const prompt = () => calls.at(-1).messages[0].content
  const material = { request: { title: 'Orders' }, profile: { sections: [{ title: 'Purpose', level: 1 }, { title: 'Security', level: 1 }], placeholders: ['RICEF_ID'] }, chunks: [], input: 'A web order.', currentHtml: DOC, currentFill: { tables: [], placeholders: { RICEF_ID: 'E-1' } }, instruction: 'Change the testing' }

  it('asks once more for template sections that were left out', async () => {
    answers = [{ htmlContent: DOC }, { sections: [{ title: 'Security', html: '<p>Two roles.</p>' }] }]
    const r = await writeSpec({ ...call, material })
    expect(prompt()).toContain('- Security')
    expect(r.html).toContain('<h2>Security</h2><p>Two roles.</p>')
    expect(r).toMatchObject({ open: [], usage: { inputTokens: 20, outputTokens: 4 } })
    answers = [{ htmlContent: DOC }, 'no']
    expect((await writeSpec({ ...call, material })).open).toEqual(['Security'])
  })

  it('changes a section, keeps the fields of the template and says what is different', async () => {
    answers = [{ changes: [{ action: 'replace', section: 'S6', html: '<h2>Testing</h2><p>Unit and e2e tests.</p>' }], placeholders: { RICEF_ID: '' } }]
    const r = await changeSpec({ ...call, material })
    expect(calls.at(-1).thinking).toBe('low')
    expect(r.html).toBe(DOC.replace('Unit tests.', 'Unit and e2e tests.'))
    expect(r).toMatchObject({ changes: 'Changed: Testing', placeholders: { RICEF_ID: 'E-1' } })
    answers = [{ changes: [] }]
    await expect(changeSpec({ ...call, material })).rejects.toThrow(/nothing to change/)
  })

  it('sends only the likely sections of a long document, and more when the AI needs it', async () => {
    const long = `<h1>T</h1>${['Alpha', 'Beta', 'Gamma', 'Delta'].map((t) => `<h2>${t}</h2><p>${`${t} words. `.repeat(900)}</p>`).join('')}`
    const big = { ...material, currentHtml: long, instruction: 'Shorten the section Gamma', input: 'Order text. '.repeat(2000) }
    expect([...sectionsToShow(splitSections(long), big.instruction)]).toContain('S4')
    expect(buildChangePrompt(big).prompt.length).toBeLessThan(long.length)
    const hidden = splitSections(long).find((p) => !buildChangePrompt(big).shown.has(p.id)).id
    // a section the AI has not seen is never overwritten
    answers = [{ changes: [{ action: 'replace', section: hidden, html: '<p>x</p>' }, { action: 'replace', section: 'S4', html: '<p>Short.</p>' }] }]
    expect((await changeSpec({ ...call, material: big })).changes).toBe('Changed: Gamma')
    answers = [{ need: [hidden, 'FS'] }, { changes: [{ action: 'replace', section: hidden, html: '<p>Short.</p>' }] }]
    await changeSpec({ ...call, material: big })
    expect(prompt()).not.toContain('"need"')
    expect(prompt()).toContain(big.input.trim())
  })
})
