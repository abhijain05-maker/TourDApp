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
const fakeAi = ({ whole, group }) => {
  const seen = { read: [], design: [], group: [], whole: [] }
  const numbers = (prompt) => [...prompt.split('YOUR SECTIONS')[1].split('>>>')[0].matchAll(/^(\d+): (.*?)(?: \(a table.*)?$/gm)].map((m) => ({ no: Number(m[1]), title: m[2], html: `<p>Text ${m[1]}</p>` }))
  const reply = (prompt) => {
    if (prompt.includes('PART OF THE FUNCTIONAL SPECIFICATION')) return seen.read.push(prompt), { json: { notes: [`Note ${/REQ-\d+/.exec(prompt)?.[0]}`] } }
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
    expect(read).toContain('REQ-LAST')
    // every group knows the notes, the shared design and the instructions of the user
    for (const p of ai.seen.group) for (const t of ['Note REQ-0', 'Entity Orders', 'Use CAP', 'Plural names']) expect(p).toContain(t)
    expect(spec.usage.inputTokens).toBe(10 * (ai.seen.read.length + 1 + ai.seen.group.length))
    expect(steps[0]).toBe(`reading 0 ${ai.seen.read.length}`)
    expect(steps.at(-1)).toBe('writing 7 7')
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
