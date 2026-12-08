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

export const guidelineText = (chunks) => chunks.map((c) => `--- ${c.guidelineName}, part ${c.chunkNo}\n${c.chunkText}`).join('\n\n')

/**
 * One question to the AI. It runs in the background, so an overloaded service gets more time than elsewhere (4, 12, 36 s).
 * signal: the limit of the whole generation. One call has a limit of its own; reaching that one throws TooLong.
 */
export async function ask({ ai, system, prompt, signal, retryDelayMs = 4000, thinking, callMs = CALL_MS }, usage) {
  const provider = getProvider(ai.id)
  const once = async () => {
    signal?.throwIfAborted()
    const timer = AbortSignal.timeout(callMs)
    try {
      return await provider.complete({ system, messages: [{ role: 'user', content: maskSecrets(prompt) }], model: ai.model, signal: signal ? AbortSignal.any([signal, timer]) : timer, thinking })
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
