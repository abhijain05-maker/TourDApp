// Asking the AI, shared by generate.js (one call) and long.js (many calls). It works with every provider of srv/lib/llm:
// no response schema, no streaming, no function of a single provider.
import { getProvider } from '../llm/provider.js'
import { extractJson, withRetry } from '../llm/generate.js'
import { maskSecrets } from '../llm/redact.js'

export class AiError extends Error {}
/** The answer does not fit into one call: it was cut off, or took too long (slow: true). */
export class TooLong extends AiError {}

const CALL_MS = 4 * 60_000

export const block = (title, text) => `${title}\n<<<\n${String(text).replace(/<<<|>>>/g, '')}\n>>>`

/**
 * What a section of the Word template holds besides text: its tables, with their caption, row labels and header row.
 * Older profiles only know "columns" of the first table.
 */
export const shapeOf = (section) => {
  const tables = section.tables ?? (section.columns ? [{ columns: section.columns }] : [])
  const hint = section.hint ? ` [template note: "${section.hint.replace(/"/g, "'")}"]` : ''
  if (!tables.length) return hint
  const one = (t) =>
    [t.caption && `"${t.caption}":`, t.columns?.length && `header row ${t.columns.join(' | ')}`, t.labels?.length && `rows labelled ${t.labels.join(' | ')}`].filter(Boolean).join(' ')
  return ` (${tables.length === 1 ? 'a table' : `${tables.length} tables`}: ${tables.map(one).join('; ')})${hint}`
}

/** The rule for the tables of the template's sections, for every prompt that writes sections. */
export const TABLE_RULE =
  '- A section listed with a template note: the note is the instruction of the template for that section (what it must contain); follow it, never copy it into the document.\n' +
  '- A section listed with tables: write each of them as an HTML table, in the listed order, with exactly the listed header row and row labels (first column), and, only when a caption is listed in quotes, that caption as a <p> right before it (never repeat the section title as a caption). Fill only values the sources give; a cell without a known value stays empty. Rows of a table with a header row and no labels: one row per item found in the sources.'

/** What the request adds to every prompt: the kind of specification and the instructions of the user. */
export const requestNotes = (request, title = 'SPECIAL INSTRUCTIONS OF THE USER') => [
  ...(request.kindNote ? [request.kindNote] : []),
  ...(request.specialInstructions ? [`${title}:\n${request.specialInstructions}`] : []),
]

export const guidelineText = (chunks) => chunks.map((c) => `--- ${c.guidelineName}, part ${c.chunkNo}\n${c.chunkText}`).join('\n\n')

/**
 * One question to the AI. It runs in the background, so an overloaded service gets more time than elsewhere (4, 12, 36 s).
 * signal: the limit of the whole generation. One call has a limit of its own; reaching that one throws TooLong.
 * images: pictures that go with the prompt, [{ mimeType, data (base64) }]
 */
export async function ask({ ai, system, prompt, images, signal, retryDelayMs = 4000, thinking, callMs = CALL_MS }, usage) {
  const provider = getProvider(ai.id)
  const once = async () => {
    signal?.throwIfAborted()
    const timer = AbortSignal.timeout(callMs)
    try {
      return await provider.complete({ system, messages: [{ role: 'user', content: maskSecrets(prompt), ...(images?.length && { images }) }], model: ai.model, signal: signal ? AbortSignal.any([signal, timer]) : timer, thinking })
    } catch (e) {
      signal?.throwIfAborted()
      // Gemini has a limit of its own (3 minutes) and then says "aborted"
      if (timer.aborted || (!e.retryable && /\babort|timed? ?out/i.test(String(e?.message)))) throw Object.assign(new TooLong(`${ai.label} did not answer in time. Try again later or choose the other AI.`), { slow: true })
      throw e
    }
  }
  const answer = await withRetry(once, { retries: 3, delayMs: retryDelayMs })
  usage.inputTokens += answer.usage?.inputTokens ?? 0
  usage.outputTokens += answer.usage?.outputTokens ?? 0
  return answer
}

/** The error for an answer that cannot be used. */
export const unusable = (ai, answer) =>
  /length|max_tokens/i.test(String(answer.finishReason ?? ''))
    ? new TooLong(`The answer of ${ai.label} was cut off because it was too long. Use a model with a larger output${ai.id === 'sap-ai-core' ? ' (AICORE_MODEL, AICORE_MAX_TOKENS)' : ''}, or ask for less at once.`)
    : new AiError(`${ai.label} did not return a usable document. Try again.`)

export const readJson = (text) => {
  try {
    return extractJson(text)
  } catch {
    return null
  }
}
