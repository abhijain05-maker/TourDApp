// The text of an uploaded file: Word (tables and headings kept), PDF, text, and the files of SAP Integration Suite
// (iFlows, message mappings, scripts, WSDL, XSD, EDMX, parameters, MANIFEST.MF), also packed in a .zip as exported from
// Cloud Integration. A .zip becomes one text with a "=== FILE: path ===" line in front of every file (integration.js).
import mammoth from 'mammoth'
import { unzipSync } from 'fflate'
import { cleanHtml, textOf } from './html.js'
import { FILE_MARK } from './integration.js'

export class FileError extends Error {}

// SAP Integration Suite: iflw (integration flow), mmap (message mapping), opmap (operation mapping), prop and propdef
// (externalized parameters), mf (MANIFEST.MF), gsh (Groovy), wsdl, xsd, edmx, xsl(t)
const TEXT_TYPES = new Set(['txt', 'md', 'groovy', 'gsh', 'iflw', 'mmap', 'opmap', 'prop', 'propdef', 'mf', 'wsdl', 'xsd', 'edmx', 'xsl', 'xslt', 'xml', 'json', 'csv', 'yaml', 'yml', 'js', 'ts', 'cds', 'abap', 'html', 'properties', 'sql'])
export const READABLE = ['docx', 'pdf', 'zip', ...TEXT_TYPES]
const MAX_UNZIPPED = 150 * 1024 * 1024
const MAX_ARCHIVE_TEXT = 3_000_000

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

const isZip = (buffer) => buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04

/** Package exports hold their description as base64 JSON (contentmetadata.md, resources.cnt). */
function base64Json(buffer) {
  try {
    const text = Buffer.from(buffer.toString('latin1').trim(), 'base64').toString('utf8')
    return JSON.stringify(JSON.parse(text), null, 1)
  } catch {
    return null
  }
}

/** Every readable file of an archive (archives inside it too, as a package export has them), each under its path. */
async function archiveText(buffer, prefix = '', depth = 0, out = { parts: [], size: 0 }) {
  let size = 0
  let files
  try {
    files = unzipSync(new Uint8Array(buffer), {
      filter: (f) => {
        size += f.originalSize
        if (size > MAX_UNZIPPED) throw new FileError('This archive is too large (more than 150 MB unpacked)')
        return !f.name.endsWith('/') && !/(^|\/)(__MACOSX|\.git)\//.test(f.name)
      },
    })
  } catch (e) {
    if (e instanceof FileError) throw e
    throw new FileError(`The archive cannot be opened: ${e.message}`)
  }
  for (const [name, bytes] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    if (out.size > MAX_ARCHIVE_TEXT) break
    const path = prefix + name
    const data = Buffer.from(bytes)
    const ext = extensionOf(name)
    if (!data.length) continue
    if (isZip(data) && ext !== 'docx') {
      if (depth < 3) await archiveText(data, `${path}/`, depth + 1, out)
      continue
    }
    let text = null
    if (/(^|\/)(contentmetadata\.md|resources\.cnt)$/i.test(name)) text = base64Json(data)
    else text = await readOne(data, ext).catch(() => null)
    text = normalizeText(text)
    if (!text) continue
    out.parts.push(`${FILE_MARK(path)}\n${text.slice(0, 400_000)}`)
    out.size += Math.min(text.length, 400_000)
  }
  return out
}

async function readOne(buffer, ext) {
  if (ext === 'pdf') return pdfText(buffer)
  if (ext === 'docx') return docxText(buffer)
  if (ext === 'html') return textOf(cleanHtml(decode(buffer)))
  if (TEXT_TYPES.has(ext)) return decode(buffer)
  return undefined
}

/** Throws FileError when no text can be read: a specification must not be written from an empty document. */
export async function readText(buffer, fileName) {
  const name = fileName || 'The file'
  const ext = extensionOf(fileName)
  if (!buffer.length) throw new FileError(`${name} is empty`)
  let text
  if (ext === 'zip') {
    const { parts } = await archiveText(buffer)
    if (!parts.length) throw new FileError(`${name} holds no file TechGen can read (iFlow, mapping, script, WSDL, XSD, EDMX, parameters, Word, PDF or text)`)
    return parts.join('\n\n')
  }
  try {
    text = await readOne(buffer, ext)
  } catch (e) {
    throw new FileError(`${name} cannot be read: ${e.message}`)
  }
  if (text === undefined)
    throw new FileError(
      ext === 'doc'
        ? `${name} is an old Word format: save it as .docx and upload it again`
        : `${name}: this kind of file is not supported (use Word, PDF, text, or the files of an integration flow: .iflw, .mmap, .groovy, .prop, .propdef, .wsdl, .xsd, .edmx, MANIFEST.MF, or a .zip of them)`,
    )
  text = normalizeText(text)
  if (!text) throw new FileError(ext === 'pdf' ? `${name} has no text (a scanned PDF?): upload a PDF with real text or the Word file` : `${name} has no text`)
  return text
}
