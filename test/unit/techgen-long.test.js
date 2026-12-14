// Specifications that do not fit into one call, through the real Gemini and SAP AI Core providers (only their clients are fake).
import { describe, it, expect, afterAll } from 'vitest'
import { registerProvider, getProvider } from '../../srv/lib/llm/provider.js'
import { createGeminiProvider } from '../../srv/lib/llm/gemini.js'
import { createSapAiCoreProvider } from '../../srv/lib/llm/sap-ai-core.js'
import { writeSpec, inputText } from '../../srv/lib/techgen/generate.js'
import { groupSections } from '../../srv/lib/techgen/long.js'

const sections = [
  { level: 1, title: 'Purpose' },
  { level: 1, title: 'Orders' },
  { level: 2, title: 'Error Handling' },
  { level: 1, title: 'Invoices' },
  { level: 2, title: 'Error Handling' },
  { level: 1, title: 'Field Mapping', columns: ['Source', 'Target'] },
  { level: 1, title: 'Security & Roles' },
]
const material = (input) => ({ request: { title: 'Web orders', specialInstructions: 'Use CAP' }, profile: { sections, tables: [{ tableIndex: 0, kind: 'columns', columns: ['Version', 'Change'] }], placeholders: ['RICEF_ID'] }, chunks: [{ guidelineName: 'CAP', chunkNo: 1, chunkText: 'Plural names' }], input })

/** An AI that answers each kind of question; whole / group decide about the document and a group of sections. */
const fakeAi = ({ whole, group, read }) => {
  const seen = { read: [], design: [], group: [], whole: [], change: [], condense: [] }
  const numbers = (prompt) => [...prompt.split('YOUR SECTIONS')[1].split('>>>')[0].matchAll(/^(\d+): (.*?)(?: \(a table.*)?$/gm)].map((m) => ({ no: Number(m[1]), title: m[2], html: `<p>Text ${m[1]}</p>` }))
  const reply = (prompt) => {
    if (prompt.includes('PART OF THE FUNCTIONAL SPECIFICATION')) return seen.read.push(prompt), { json: { notes: read?.(prompt) ?? [`Note ${/REQ-\d+/.exec(prompt)?.[0]}`] } }
    if (prompt.startsWith('NOTES\n<<<')) return seen.condense.push(prompt), { json: { notes: ['Condensed REQ-0 to REQ-3999'] } }
    // the check for names and codes of the sources: this AI finds nothing to add
    if (prompt.includes('WHAT THE USER WANTS CHANGED')) return seen.change.push(prompt), { json: { changes: [] } }
    if (prompt.includes('"design"')) return seen.design.push(prompt), { json: { title: 'Web <orders>', design: ['Entity Orders'], tables: [{ tableIndex: 0, rows: [['1.0', 'New']] }], placeholders: { RICEF_ID: 'E-1' } } }
    if (prompt.includes('YOUR SECTIONS')) return seen.group.push(prompt), group?.(numbers(prompt), seen) ?? { json: { sections: numbers(prompt) } }
    return seen.whole.push(prompt), whole()
  }
  return { seen, reply }
}
const CLIENT = {
  gemini: (reply) =>
    createGeminiProvider({
      env: { GEMINI_API_KEY: 'x' },
      createClient: () => ({
        models: {
          generateContent: async (r) => {
            const a = reply(r.contents[0].parts[0].text)
            return { text: a.text ?? JSON.stringify(a.json), candidates: [{ finishReason: a.cut ? 'MAX_TOKENS' : 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } }
          },
        },
      }),
    }),
  'sap-ai-core': (reply) =>
    createSapAiCoreProvider({
      env: { AICORE_SERVICE_KEY: '{}' },
      createClient: () => ({
        chatCompletion: async (r) => {
          const a = reply(r.messages[1].content)
          return { getContent: () => a.text ?? JSON.stringify(a.json), getFinishReason: () => (a.cut ? 'length' : 'stop'), getTokenUsage: () => ({ prompt_tokens: 10, completion_tokens: 5 }) }
        },
      }),
    }),
}
const originals = Object.keys(CLIENT).map(getProvider)
afterAll(() => originals.forEach(registerProvider))

const EXPECTED =
  '<h1>Web &lt;orders&gt;</h1><h2>Purpose</h2><p>Text 1</p><h2>Orders</h2><p>Text 2</p><h3>Error Handling</h3><p>Text 3</p><h2>Invoices</h2><p>Text 4</p><h3>Error Handling</h3><p>Text 5</p><h2>Field Mapping</h2><p>Text 6</p><h2>Security &amp; Roles</h2><p>Text 7</p>'

describe.each(Object.keys(CLIENT))('a long specification with %s', (id) => {
  const run = (ai, input, options) => {
    registerProvider(CLIENT[id](ai.reply))
    return writeSpec({ material: material(input), ai: { id, label: id, model: 'm' }, retryDelayMs: 1, ...options })
  }
  const long = Array.from({ length: 4000 }, (_, i) => `REQ-${i} The order has a rule about field F${i} and its value.`).join('\n')

  it('reads all parts of several files, then writes every section', async () => {
    const { text, cut } = inputText([
      { fileName: 'a.txt', extractedText: long },
      { fileName: 'b.txt', extractedText: 'The last file: REQ-LAST' },
    ])
    expect(cut).toEqual([])
    expect(text.length).toBeGreaterThan(200_000)
    const ai = fakeAi({})
    const steps = []
    const spec = await run(ai, text, { progress: (...s) => steps.push(s.join(' ')) })
    expect(spec.html).toBe(EXPECTED)
    expect(spec).toMatchObject({ open: [], tables: [{ tableIndex: 0, rows: [['1.0', 'New']] }], placeholders: { RICEF_ID: 'E-1' } })
    expect(ai.seen.whole).toHaveLength(0)
    // nothing is left out: every requirement was in one of the parts
    const read = ai.seen.read.join('\n')
    expect(Array.from({ length: 4000 }, (_, i) => i).filter((i) => !read.includes(`REQ-${i} `))).toEqual([])
    // a part knows its file; a small file is not summed up but goes into every call whole
    expect(ai.seen.read[1]).toContain('a.txt, part 2 of ')
    expect(read).not.toContain('REQ-LAST')
    // every group knows the notes (with their file), the small file, the shared design and the instructions of the user
    for (const p of ai.seen.group) for (const t of ['[a.txt, part 1 of', 'Note REQ-0', 'REQ-LAST', 'Entity Orders', 'Use CAP', 'Plural names']) expect(p).toContain(t)
    // the field names F1 to F3999 are not in this document: the check asks for them once and reports what is left
    expect(ai.seen.change).toHaveLength(1)
    expect(ai.seen.change[0]).toMatch(/These names and codes are in the source files[\s\S]*- F\d+: REQ-\d+ The order has a rule about field F\d+/)
    expect(spec.unplaced).toHaveLength(3990)
    expect(spec.usage.inputTokens).toBe(10 * (ai.seen.read.length + 1 + ai.seen.group.length + ai.seen.change.length))
    expect(steps[0]).toBe(`reading 0 ${ai.seen.read.length}`)
    expect(steps.slice(-2)).toEqual(['writing 7 7', 'checking'])
  })

  it('condenses notes too long for one call for the design, and gives every group the notes closest to it', async () => {
    // a long note for every requirement: far more notes than fit into one call
    const ai = fakeAi({ read: (prompt) => [...prompt.matchAll(/REQ-(\d+) /g)].map((m) => `Requirement ${m[1]} ${Number(m[1]) % 2 ? 'Invoices' : 'Orders'} ${'detail '.repeat(4)}`) })
    await run(ai, long)
    expect(ai.seen.condense.length).toBeGreaterThan(0)
    expect(ai.seen.design[0]).toContain('condensed notes')
    expect(ai.seen.design[0]).toContain('Condensed REQ-0 to REQ-3999')
    const invoices = ai.seen.group.find((p) => /YOUR SECTIONS[\s\S]*: Invoices/.test(p))
    expect(invoices).toContain('the notes closest to your sections')
    expect(invoices.length).toBeLessThan(200_000)
    expect(invoices).toMatch(/Requirement \d*[13579] Invoices/)
  })

  it('writes in sections when the answer to one call is cut off; a short one stays one call', async () => {
    const ai = fakeAi({ whole: () => ({ text: '{"htmlContent":"<h1>Web', cut: true }) })
    expect((await run(ai, 'A short text')).html).toBe(EXPECTED)
    expect([ai.seen.whole.length, ai.seen.read.length]).toEqual([1, 0])

    const small = fakeAi({ whole: () => ({ json: { htmlContent: EXPECTED } }) })
    expect((await run(small, 'A short text')).html).toBe(EXPECTED)
    expect([small.seen.whole.length, small.seen.design.length, small.seen.group.length]).toEqual([1, 0, 0])
  })

  it('asks in halves for what was cut off; a section that never comes is open', async () => {
    const ai = fakeAi({ group: (list) => (list.length > 2 || list[0].no === 6 ? { text: '{"sections":[{"no":', cut: true } : null) })
    const spec = await run(ai, long)
    expect(spec.open).toEqual(['Field Mapping'])
    expect(spec.html).toBe(EXPECTED.replace('<p>Text 6</p>', '<p>To be confirmed.</p>'))
  })

  it('fails with the reason when the AI refuses', async () => {
    const ai = fakeAi({
      group: () => {
        throw Object.assign(new Error('no'), { status: 401 })
      },
    })
    await expect(run(ai, long)).rejects.toThrow(/rejected the/)
  })

  it('gives up with a clear message when the AI does not answer at all', async () => {
    const ai = fakeAi({})
    let calls = 0
    const provider = { ...CLIENT[id](ai.reply), complete: (r) => (calls++, new Promise((_, no) => r.signal.addEventListener('abort', () => no(new Error('canceled'))))) }
    registerProvider(provider)
    await expect(writeSpec({ material: material(long), ai: { id, label: id, model: 'm' }, callMs: 30 })).rejects.toThrow(/did not answer in time/)
    expect(calls).toBeLessThanOrEqual(6)
  })

  it('a call that takes too long is replaced by shorter ones', async () => {
    const ai = fakeAi({})
    const provider = CLIENT[id](ai.reply)
    const complete = provider.complete
    provider.complete = (r) => (r.messages[0].content.includes('"htmlContent"') ? new Promise((_, no) => r.signal.addEventListener('abort', () => no(new Error('canceled')))) : complete(r))
    registerProvider(provider)
    const spec = await writeSpec({ material: material('A short text'), ai: { id, label: id, model: 'm' }, callMs: 200 })
    expect(spec.html).toBe(EXPECTED)
  })
})

it('keeps chapters together and limits the number of calls', () => {
  expect(groupSections(sections).map((g) => g.length)).toEqual([3, 3, 1])
  const many = Array.from({ length: 120 }, (_, i) => ({ level: i % 4 ? 2 : 1, title: `S${i}` }))
  expect(groupSections(many).flat()).toEqual(many)
  expect(groupSections(many).length).toBeLessThanOrEqual(24)
})
