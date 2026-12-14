// A screenshot as text. The AI writes down what the picture shows once, when it is uploaded; the text is stored like the
// text of any other file. So every later step (a change, Rewrite Everything, long documents read in parts) works with
// it, with Gemini and SAP AI Core alike, and the picture is sent to the AI only once.
// Secrets in a picture cannot be masked: what it shows goes to the chosen AI as it is.
import { AiError, ask, readJson } from './ask.js'

export const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }

const extensionOf = (name) => /\.([^.\\/]+)$/.exec(String(name ?? ''))?.[1].toLowerCase() ?? ''
export const isImage = (fileName) => !!IMAGE_TYPES[extensionOf(fileName)]

/** The real type of the picture, from its first bytes (the name can lie). */
const typeOf = (b) =>
  b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
    ? 'image/png'
    : b[0] === 0xff && b[1] === 0xd8
      ? 'image/jpeg'
      : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'
        ? 'image/webp'
        : null

const SYSTEM = [
  'You write down what a screenshot shows, for colleagues who write a technical specification from it and cannot see the picture.',
  'Write every visible text exactly as shown: titles, labels with their values, field names and technical names, table contents (one row per line, cells separated by " | "), messages with their codes and types, buttons, menu paths, tabs, URLs, settings and their values.',
  'For a diagram or a flow (for example an integration flow): every box with its name and type, and every arrow with where it starts and ends and its label.',
  'Say in one line first what kind of screen it is (for example "SAP GUI transaction VA03", "Fiori app", "Cloud Integration iFlow editor", "error message"), if the picture shows it.',
  'Add nothing that is not visible: no guesses, no explanations, no advice. Text you cannot read: write [unreadable].',
  'Return one JSON object and nothing else.',
].join('\n')

/** @returns {Promise<string>} the text of the screenshot; throws AiError when it cannot be read */
export async function imageText(buffer, fileName, ai) {
  const mimeType = typeOf(buffer)
  if (!mimeType) throw new AiError(`${fileName} is not a PNG, JPEG or WebP picture`)
  const usage = { inputTokens: 0, outputTokens: 0 }
  const answer = await ask(
    {
      ai,
      system: SYSTEM,
      prompt: `The screenshot "${fileName}" is attached. Return { "text": "everything it shows, as described" }.`,
      images: [{ mimeType, data: buffer.toString('base64') }],
      thinking: 'low',
      retryDelayMs: 2000,
      callMs: 120_000,
    },
    usage,
  )
  const text = readJson(answer.text)?.text
  if (typeof text !== 'string' || !text.trim()) throw new AiError(`${ai.label} could not read the screenshot ${fileName}. Try again or describe it in the instruction.`)
  return `[Screenshot ${fileName}, written down by ${ai.label}]\n${text.trim()}`
}
