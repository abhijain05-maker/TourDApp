// The text of an uploaded file: Word (tables and headings kept), PDF, text, Groovy scripts and iFlows.
import mammoth from 'mammoth'
import { cleanHtml, textOf } from './html.js'

export class FileError extends Error {}

const TEXT_TYPES = new Set(['txt', 'md', 'groovy', 'iflw', 'xml', 'json', 'csv', 'yaml', 'yml', 'js', 'ts', 'cds', 'abap', 'html', 'properties'])

/** The bytes of a LargeBinary, whichever way CAP hands it over (base64 text, Buffer or stream). */
export async function toBuffer(content) {
  if (content == null) return Buffer.alloc(0)
  if (Buffer.isBuffer(content)) return content
  if (typeof content === 'string') return Buffer.from(content, 'base64')
  if (content instanceof Uint8Array) return Buffer.from(content)
  const parts = []
  for await (const part of content) parts.push(Buffer.from(part))
  return Buffer.concat(parts)
}

const extensionOf = (name) => /\.([^.\\/]+)$/.exec(String(name ?? ''))?.[1].toLowerCase() ?? ''

async function pdfText(buffer) {
  const { extractText } = await import('unpdf')
  const { text } = await extractText(new Uint8Array(buffer), { mergePages: false })
  return text.join('\n\n')
}

async function docxText(buffer) {
  const { value } = await mammoth.convertToHtml({ buffer }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) })
  return textOf(cleanHtml(value))
}

const decode = (buffer) => {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder('windows-1252').decode(buffer)
  }
}

const normalizeText = (text) =>
  String(text ?? '')
    .replaceAll('\u0000', '')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** Throws FileError when no text can be read: a specification must not be written from an empty document. */
export async function readText(buffer, fileName) {
  const name = fileName || 'The file'
  const ext = extensionOf(fileName)
  if (!buffer.length) throw new FileError(`${name} is empty`)
  let text
  try {
    if (ext === 'pdf') text = await pdfText(buffer)
    else if (ext === 'docx') text = await docxText(buffer)
    else if (ext === 'html') text = textOf(cleanHtml(decode(buffer)))
    else if (TEXT_TYPES.has(ext)) text = decode(buffer)
  } catch (e) {
    throw new FileError(`${name} cannot be read: ${e.message}`)
  }
  if (text === undefined)
    throw new FileError(ext === 'doc' ? `${name} is an old Word format: save it as .docx and upload it again` : `${name}: this kind of file is not supported (use .docx, .pdf, .txt, .groovy or .iflw)`)
  text = normalizeText(text)
  if (!text) throw new FileError(ext === 'pdf' ? `${name} has no text (a scanned PDF?): upload a PDF with real text or the Word file` : `${name} has no text`)
  return text
}
