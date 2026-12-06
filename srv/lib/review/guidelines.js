// Guideline documents: the text of a Word, PDF, Markdown or text file, split into sections, and draft rules from it
// without AI (headings and "must / should / never" sentences). The AI version is in ai.js; both only PROPOSE rules,
// a person ticks the ones to keep.
import { unzipSync, strFromU8, inflateSync, unzlibSync } from 'fflate'

export const MAX_TEXT = 400_000

export class GuidelineError extends Error {}

const decodeXml = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')

/** Word (.docx): paragraphs in order; heading styles become Markdown headings, list paragraphs bullets. */
export function docxText(bytes) {
  let files
  try {
    files = unzipSync(bytes, { filter: (f) => f.name === 'word/document.xml' })
  } catch {
    throw new GuidelineError('This Word file cannot be opened (is it a .docx?)')
  }
  const xml = files['word/document.xml']
  if (!xml) throw new GuidelineError('This file has no Word document inside')
  const doc = strFromU8(xml)
  const out = []
  for (const p of doc.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []) {
    const style = /<w:pStyle w:val="([^"]+)"/.exec(p)?.[1] ?? ''
    const list = /<w:numPr[\s/>]/.test(p)
    const text = decodeXml(
      (p.match(/<w:t(?: [^>]*)?>[^<]*<\/w:t>|<w:tab\/>|<w:br\/>/g) ?? [])
        .map((t) => (t.startsWith('<w:tab') ? '\t' : t.startsWith('<w:br') ? '\n' : t.replace(/<[^>]+>/g, '')))
        .join(''),
    ).trim()
    if (!text) continue
    const level = /^(?:Heading|berschrift|Titre|Title)(\d)?/i.exec(style) ? Number(/(\d)/.exec(style)?.[1] ?? 1) : 0
    if (level) out.push('#'.repeat(Math.min(level, 4)) + ' ' + text)
    else if (list) out.push('- ' + text)
    else out.push(text)
  }
  return out.join('\n\n')
}

// --- PDF: best effort. Text in (Flate) content streams with simple fonts reads well; scanned pages and fonts with
// their own encodings do not, and then the user is told to paste the text.

function pdfString(s) {
  // a literal string (…) with escapes
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, e) => {
    if (/^[0-7]/.test(e)) return String.fromCharCode(parseInt(e, 8))
    return { n: '\n', r: '\r', t: '\t', b: '', f: '', '(': '(', ')': ')', '\\': '\\' }[e]
  })
}

function hexString(h) {
  const clean = h.replace(/\s/g, '')
  let out = ''
  // two-byte (UTF-16BE) when it starts with a BOM, else one byte per char
  if (/^feff/i.test(clean)) {
    for (let i = 4; i + 3 < clean.length; i += 4) out += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16))
  } else for (let i = 0; i + 1 < clean.length; i += 2) out += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16))
  return out
}

function streamText(content) {
  const lines = []
  let line = ''
  const re = /\[((?:[^\]\\]|\\.)*)\]\s*TJ|\(((?:[^()\\]|\\.|\((?:[^()\\]|\\.)*\))*)\)\s*(?:Tj|'|")|<([0-9a-fA-F\s]+)>\s*Tj|(T\*|Td|TD|Tm|ET)/g
  let m
  while ((m = re.exec(content))) {
    if (m[1] !== undefined) {
      for (const part of m[1].match(/\((?:[^()\\]|\\.)*\)|<[0-9a-fA-F\s]+>|-?\d+(?:\.\d+)?/g) ?? []) {
        if (part.startsWith('(')) line += pdfString(part.slice(1, -1))
        else if (part.startsWith('<')) line += hexString(part.slice(1, -1))
        else if (Number(part) < -200 && !/\s$/.test(line)) line += ' ' // a wide gap is a space
      }
    } else if (m[2] !== undefined) line += pdfString(m[2])
    else if (m[3] !== undefined) line += hexString(m[3])
    else if (m[4]) {
      if (line.trim()) lines.push(line.trim())
      line = ''
    }
  }
  if (line.trim()) lines.push(line.trim())
  return lines.join('\n')
}

export function pdfText(bytes) {
  const buf = Buffer.from(bytes)
  const raw = buf.toString('latin1')
  if (!raw.startsWith('%PDF')) throw new GuidelineError('This is not a PDF file')
  const parts = []
  const re = /<<([\s\S]*?)>>\s*stream\r?\n/g
  let m
  while ((m = re.exec(raw))) {
    const dict = m[1]
    const start = m.index + m[0].length
    const end = raw.indexOf('endstream', start)
    if (end < 0) break
    if (/\/Subtype\s*\/(Image|XML)|\/Type\s*\/(XObject|Metadata|XRef|ObjStm)|\/Length1|\/FontFile/.test(dict)) continue
    let data = buf.subarray(start, end)
    if (/\/FlateDecode/.test(dict)) {
      try {
        data = Buffer.from(unzlibSync(new Uint8Array(data)))
      } catch {
        try {
          data = Buffer.from(inflateSync(new Uint8Array(data)))
        } catch {
          continue
        }
      }
    } else if (/\/Filter/.test(dict)) continue
    const text = streamText(data.toString('latin1'))
    if (text) parts.push(text)
    re.lastIndex = end
  }
  return parts.join('\n\n')
}

/** @returns {{text:string, kind:string, warning:string|null}} */
export function extractText(name, base64OrText, { isText = false } = {}) {
  const ext = String(name ?? '').toLowerCase().split('.').pop()
  let text
  let kind = ext
  let warning = null
  if (isText) {
    text = String(base64OrText ?? '')
    kind = 'paste'
  } else {
    const bytes = Buffer.from(String(base64OrText ?? ''), 'base64')
    if (ext === 'docx') text = docxText(new Uint8Array(bytes))
    else if (ext === 'pdf') {
      text = pdfText(bytes)
      const letters = (text.match(/[A-Za-zÀ-ÿ]/g) ?? []).length
      if (letters < 200 || letters / Math.max(text.length, 1) < 0.5)
        warning = 'Little readable text was found in this PDF (scanned pages or special fonts). If the rules look wrong, paste the text instead.'
    } else if (['md', 'markdown', 'txt', 'text', 'adoc', 'rst'].includes(ext)) {
      text = bytes.toString('utf8')
      kind = ext === 'markdown' ? 'md' : ext === 'text' ? 'txt' : ext
    } else if (ext === 'doc') throw new GuidelineError('Old Word files (.doc) cannot be read: save the document as .docx or PDF')
    else throw new GuidelineError('Upload a PDF, Word (.docx), Markdown or text file')
  }
  text = text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  if (!text) throw new GuidelineError('No text was found in this document. Paste the text instead.')
  if (text.length > MAX_TEXT) {
    text = text.slice(0, MAX_TEXT)
    warning = (warning ? warning + ' ' : '') + 'The document is very long: only the first part is used.'
  }
  return { text, kind, warning }
}

/** Sections by heading (Markdown "#" headings, or short lines in Title Case / numbered "3.2 Naming"). */
export function splitSections(text) {
  const sections = []
  let cur = { title: 'Introduction', lines: [] }
  const isHeading = (line, next) => {
    if (/^#{1,6}\s+\S/.test(line)) return line.replace(/^#+\s*/, '')
    if (/^\d+(\.\d+)*\.?\s+[A-ZÄÖÜ][^.!?]{2,80}$/.test(line)) return line
    if (line.length < 70 && /^[A-ZÄÖÜ][^.!?:;]{2,}$/.test(line) && (!next || next === '')) return null
    return null
  }
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    const heading = isHeading(line, lines[i + 1]?.trim())
    if (heading) {
      if (cur.lines.join('').trim()) sections.push(cur)
      cur = { title: heading.trim().slice(0, 200), lines: [] }
    } else cur.lines.push(lines[i])
  }
  if (cur.lines.join('').trim()) sections.push(cur)
  return sections.map((s) => ({ title: s.title, text: s.lines.join('\n').trim() }))
}

const RULE_WORDS = /\b(must|must not|should|should not|shall|never|always|do not|don't|avoid|required|forbidden|prohibited|use only|only use|mandatory)\b/i
const CATEGORY_WORDS = [
  ['security', /secur|password|secret|token|auth|xss|inject|encrypt|credential|permission|role/i],
  ['performance', /perform|fast|slow|cache|loop|query|memory|n\+1|batch/i],
  ['i18n', /i18n|translat|text|language|locale/i],
  ['naming', /nam(e|ing)|camel|prefix|suffix|format|indent|style/i],
  ['testing', /test|coverage|mock|unit/i],
  ['docs', /comment|document|jsdoc|readme/i],
  ['ux', /accessib|aria|label|fiori|screen reader|ux|ui\b/i],
  ['correctness', /error|exception|null|undefined|valid|check/i],
  ['maintainability', /duplicat|complex|function|module|clean|dead code|refactor/i],
]

export const guessCategory = (text) => CATEGORY_WORDS.find(([, re]) => re.test(text))?.[0] ?? 'general'
const guessSeverity = (text) => (/\b(must not|never|forbidden|prohibited|mandatory|must|shall)\b/i.test(text) ? (/(secur|password|secret|inject)/i.test(text) ? 'blocker' : 'major') : /\b(should|avoid)\b/i.test(text) ? 'minor' : 'info')

const PREFIX = { security: 'SEC', performance: 'PERF', i18n: 'I18N', naming: 'NAME', testing: 'TEST', docs: 'DOC', ux: 'UX', correctness: 'COR', maintainability: 'MNT', general: 'GL' }

/** Draft rules without AI: every bullet or sentence that says must / should / never becomes one. */
export function draftRulesWithoutAi(text, { docName = 'document', max = 80 } = {}) {
  const out = []
  const seen = new Set()
  const counters = {}
  for (const section of splitSections(text)) {
    const candidates = section.text
      .split(/\n+/)
      .flatMap((l) => (/^\s*([-*•]|\d+[.)])\s+/.test(l) ? [l.replace(/^\s*([-*•]|\d+[.)])\s+/, '')] : l.split(/(?<=[.!?])\s+(?=[A-Z])/)))
      .map((s) => s.trim())
      .filter((s) => s.length >= 15 && s.length <= 400 && RULE_WORDS.test(s))
    for (const sentence of candidates) {
      const key = sentence.toLowerCase().replace(/\W+/g, ' ')
      if (seen.has(key)) continue
      seen.add(key)
      const category = guessCategory(section.title + ' ' + sentence)
      const prefix = PREFIX[category]
      counters[prefix] = (counters[prefix] ?? 0) + 1
      const title = sentence.replace(/\s+/g, ' ').replace(/[.:;]$/, '')
      out.push({
        code: `${prefix}-${String(counters[prefix]).padStart(3, '0')}`,
        title: title.length > 120 ? title.slice(0, 117).replace(/\s+\S*$/, '') + '…' : title,
        description: sentence,
        severity: guessSeverity(sentence),
        category,
        appliesTo: '',
        source: `${docName} › ${section.title}`.slice(0, 500),
      })
      if (out.length >= max) return out
    }
  }
  return out
}
