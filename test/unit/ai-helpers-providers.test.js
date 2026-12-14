// The AI helpers (explain a check, retrospective, import of a spreadsheet runbook) work with BOTH providers, like the AI
// everywhere else: they only call provider.complete({ system, messages, schema, schemaName, model, signal }). Here they run
// through the real Gemini and SAP Generative AI Hub adapters with fake SDK clients, and every schema is checked against the
// rules of strict structured output (what SAP AI Core's json_schema mode and Gemini's responseJsonSchema both accept).
import { describe, it, expect } from 'vitest'
import { createGeminiProvider } from '../../srv/lib/llm/gemini.js'
import { createSapAiCoreProvider } from '../../srv/lib/llm/sap-ai-core.js'
import { EXPLAIN_SCHEMA, EXPLAIN_SCHEMA_NAME, explainCheck } from '../../srv/lib/llm/explain.js'
import { RETRO_SCHEMA, RETRO_SCHEMA_NAME, writeRetrospective } from '../../srv/lib/llm/retro.js'
import {
  COLUMNS_SCHEMA,
  COLUMNS_SCHEMA_NAME,
  PHASE_SCHEMA,
  PHASES_SCHEMA_NAME,
  PHASE_SCHEMA as PHASES,
  classifyPhases,
  mapColumnsWithAi,
} from '../../srv/lib/llm/runbook-import.js'
import { retroFacts } from '../../srv/lib/cutover/retro.js'

const SCHEMAS = { EXPLAIN_SCHEMA, RETRO_SCHEMA, COLUMNS_SCHEMA, PHASE_SCHEMA }

/** The rules of strict structured output: every object is closed and lists all its properties as required. */
function strictProblems(schema, path = 'schema') {
  const out = []
  if (schema.type === 'object') {
    if (schema.additionalProperties !== false)
      out.push(`${path}: additionalProperties must be false`)
    const keys = Object.keys(schema.properties ?? {}).sort()
    if (JSON.stringify([...(schema.required ?? [])].sort()) !== JSON.stringify(keys))
      out.push(`${path}: every property must be required`)
    for (const k of keys) out.push(...strictProblems(schema.properties[k], `${path}.${k}`))
  } else if (schema.type === 'array') {
    if (!schema.items) out.push(`${path}: an array needs items`)
    else out.push(...strictProblems(schema.items, `${path}[]`))
  } else if (!['string', 'integer', 'number', 'boolean'].includes(schema.type)) {
    out.push(`${path}: unsupported type ${schema.type}`)
  }
  for (const bad of ['oneOf', 'anyOf', 'allOf', 'patternProperties', '$ref', 'format', 'pattern'])
    if (bad in schema) out.push(`${path}: "${bad}" is not accepted by every provider`)
  return out
}

describe('the schemas of the AI helpers', () => {
  for (const [name, schema] of Object.entries(SCHEMAS))
    it(`${name} follows the rules of strict structured output`, () => {
      expect(schema.type).toBe('object')
      expect(strictProblems(schema)).toEqual([])
    })
})

// ---- the two adapters, with the fake clients of test/unit/providers.test.js ---------------------------------------

const answers = {
  [EXPLAIN_SCHEMA_NAME]: {
    summary: 'S',
    causes: [{ title: 'T', why: 'W', check: 'C' }],
    nextSteps: ['N'],
    needsInfo: [],
  },
  [RETRO_SCHEMA_NAME]: {
    summary: 'S',
    wentWell: [],
    problems: [{ title: 'P', what: 'W', suggestion: 'S' }],
    changes: ['C'],
    risks: [],
  },
  [COLUMNS_SCHEMA_NAME]: {
    headerRow: 0,
    columns: {
      no: -1,
      task: 1,
      phase: -1,
      owner: 2,
      minutes: -1,
      start: -1,
      end: -1,
      depends: -1,
      detail: -1,
      rollback: -1,
      note: -1,
    },
  },
  [PHASES_SCHEMA_NAME]: { phases: [{ i: 0, phase: 'verify' }] },
}

/** A Gemini whose SDK client records what it is sent and answers by the schema it was asked for. */
function gemini(calls) {
  const answerFor = (schema) =>
    Object.entries(SCHEMAS)
      .map(([, s], i) => [s, Object.values(answers)[i]])
      .find(([s]) => s === schema)?.[1]
  return createGeminiProvider({
    env: { GEMINI_API_KEY: 'k', GEMINI_MODEL: 'gemini-test' },
    createClient: () => ({
      models: {
        generateContent: async (params) => {
          calls.push(params)
          return {
            text: JSON.stringify(answerFor(params.config.responseJsonSchema)),
            usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5 },
          }
        },
      },
    }),
  })
}

/** A SAP Generative AI Hub whose orchestration client records the configuration and the request. */
function sap(calls, { rejectFormat = false, fence = false, wanted } = {}) {
  return createSapAiCoreProvider({
    env: { AICORE_SERVICE_KEY: '{}', AICORE_MODEL: 'gpt-test', AICORE_RESOURCE_GROUP: 'default' },
    createClient: (config, deployment) => ({
      chatCompletion: async (request) => {
        calls.push({ config, deployment, request })
        const format = config.promptTemplating.prompt?.response_format
        if (rejectFormat && format) {
          const e = new Error('Request failed')
          e.cause = {
            status: 400,
            response: {
              status: 400,
              data: { error: 'response_format json_schema is not supported' },
            },
          }
          throw e
        }
        const schema = format?.json_schema?.schema
        const name = format?.json_schema?.name ?? wanted
        const body = JSON.stringify(
          Object.values(answers)[Object.values(SCHEMAS).indexOf(schema)] ?? answers[name],
        )
        return {
          getContent: () => (fence ? '```json\n' + body + '\n```' : body),
          getTokenUsage: () => ({ prompt_tokens: 5, completion_tokens: 5 }),
        }
      },
    }),
  })
}

const item = {
  title: 'S4_DEV {{?secret}}',
  category: 'destinations',
  kind: 'destination',
  status: 'open',
  data: { summary: 'x', attrs: {}, verify: [] },
}
const facts = retroFacts({ plan: { name: 'R', status: 'done' }, tasks: [], plannedMinutes: 0 })

for (const [label, make] of [
  ['Gemini', (calls, o) => gemini(calls, o)],
  ['SAP Generative AI Hub', (calls, o) => sap(calls, o)],
]) {
  describe(`the AI helpers through ${label}`, () => {
    it('explains a check', async () => {
      const calls = []
      const provider = make(calls)
      const out = await explainCheck({
        complete: (r) => provider.complete(r),
        item,
        symptom: '403',
        model: provider.defaultModel(),
      })
      expect(out.explanation.causes[0].title).toBe('T')
      const sent = calls[0]
      if (label === 'Gemini') {
        expect(sent.model).toBe('gemini-test')
        expect(sent.config.responseJsonSchema).toBe(EXPLAIN_SCHEMA)
        expect(sent.config.responseMimeType).toBe('application/json')
        expect(sent.config.systemInstruction).toMatch(/ONE check/)
        expect(sent.contents[0].parts[0].text).toContain('S4_DEV {{?secret}}')
      } else {
        expect(sent.config.promptTemplating.model.name).toBe('gpt-test')
        expect(sent.config.promptTemplating.prompt.response_format.json_schema).toMatchObject({
          name: EXPLAIN_SCHEMA_NAME,
          strict: true,
          schema: EXPLAIN_SCHEMA,
        })
        expect(sent.deployment).toEqual({ resourceGroup: 'default' })
        // the orchestration service would read "{{?name}}" as a placeholder: the adapter breaks the sequence
        expect(sent.request.messages[1].content).toContain('S4_DEV { {?secret}}')
        expect(sent.request.messages[1].content).not.toContain('{{?')
      }
    })

    it('reads the retrospective', async () => {
      const calls = []
      const provider = make(calls)
      const out = await writeRetrospective({
        complete: (r) => provider.complete(r),
        facts,
        model: provider.defaultModel(),
      })
      expect(out.review.problems[0].title).toBe('P')
      if (label === 'Gemini') expect(calls[0].config.responseJsonSchema).toBe(RETRO_SCHEMA)
      else
        expect(calls[0].config.promptTemplating.prompt.response_format.json_schema.name).toBe(
          RETRO_SCHEMA_NAME,
        )
    })

    it('finds the columns of a sheet and sorts the tasks into phases', async () => {
      const calls = []
      const provider = make(calls)
      const complete = (r) => provider.complete(r)
      const cols = await mapColumnsWithAi({
        complete,
        rows: [['Zeile', 'Aktivität', 'Wer']],
        model: provider.defaultModel(),
      })
      expect(cols.columns).toEqual({ task: 1, owner: 2 })
      const phases = await classifyPhases({
        complete,
        tasks: [{ title: 'Smoke test' }],
        model: provider.defaultModel(),
      })
      expect(phases).toEqual({ 0: 'verify' })
      if (label === 'Gemini') {
        expect(calls.map((c) => c.config.responseJsonSchema)).toEqual([COLUMNS_SCHEMA, PHASES])
      } else {
        expect(
          calls.map((c) => c.config.promptTemplating.prompt.response_format.json_schema.name),
        ).toEqual([COLUMNS_SCHEMA_NAME, PHASES_SCHEMA_NAME])
      }
    })
  })
}

describe('a model behind SAP Generative AI Hub that cannot do json_schema', () => {
  it('still answers: the adapter asks again without the format, and a fenced answer is read', async () => {
    const calls = []
    // without a format in the request the fake cannot tell which answer is wanted: the test says so
    const provider = sap(calls, { rejectFormat: true, fence: true, wanted: EXPLAIN_SCHEMA_NAME })
    const out = await explainCheck({
      complete: (r) => provider.complete(r),
      item,
      model: provider.defaultModel(),
    })
    expect(out.explanation.summary).toBe('S')
    expect(calls).toHaveLength(2)
    expect(calls[0].config.promptTemplating.prompt.response_format).toBeDefined()
    expect(calls[1].config.promptTemplating.prompt).toBeUndefined()
  })

  it('says what is missing when no model is set, instead of failing in the helper', async () => {
    const provider = createSapAiCoreProvider({
      env: { AICORE_SERVICE_KEY: '{}' },
      createClient: () => ({}),
    })
    await expect(
      explainCheck({ complete: (r) => provider.complete(r), item, model: provider.defaultModel() }),
    ).rejects.toThrow(/set AICORE_MODEL/)
  })
})

describe('a provider that is busy for a moment', () => {
  const busy = () => Object.assign(new Error('The model is overloaded'), { retryable: true })

  it('is asked again, like the generator does, and a permanent error is not', async () => {
    let calls = 0
    const out = await explainCheck({
      complete: async () => {
        if (++calls === 1) throw busy()
        return { text: JSON.stringify(answers[EXPLAIN_SCHEMA_NAME]) }
      },
      item,
    })
    expect(calls).toBe(2)
    expect(out.explanation.summary).toBe('S')

    let permanent = 0
    await expect(
      explainCheck({
        complete: async () => {
          permanent++
          throw new Error('The API key was rejected')
        },
        item,
      }),
    ).rejects.toThrow(/rejected/)
    expect(permanent).toBe(1)
  })
})

describe('a screenshot with the prompt', () => {
  const images = [{ mimeType: 'image/png', data: 'iVBORw0K' }]

  it('goes to Gemini as inline data and to SAP AI Core as a data URL next to the text', async () => {
    const gem = []
    await gemini(gem).complete({ system: 's', messages: [{ role: 'user', content: 'Read it', images }] })
    expect(gem[0].contents[0].parts).toEqual([{ text: 'Read it' }, { inlineData: { mimeType: 'image/png', data: 'iVBORw0K' } }])

    const hub = []
    await sap(hub, { wanted: 'x' }).complete({ system: 's', messages: [{ role: 'user', content: 'Read it', images }] })
    expect(hub[0].request.messages[1].content).toEqual([
      { type: 'text', text: 'Read it' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0K' } },
    ])
    // without a picture the content stays plain text
    await sap(hub, { wanted: 'x' }).complete({ system: 's', messages: [{ role: 'user', content: 'Plain' }] })
    expect(hub[1].request.messages[1].content).toBe('Plain')
  })
})
