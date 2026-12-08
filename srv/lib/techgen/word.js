// The customer's Word template. analyseTemplate() finds out what is in it: the headings the specification should follow,
// the tables in front of the body (change history, approvals) and {{PLACEHOLDERS}}. fillTemplate() writes the
// specification into a copy: cover, header, footer, logo and styles stay, the sample body is replaced.
//
// Where the body starts: at a {{TECH_SPEC_CONTENT}} paragraph if the template has one (what follows it is kept),
// otherwise after the table of contents, otherwise at the first heading, otherwise at the end.
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'
import { blocksOf, decodeEntities } from './html.js'

export class TemplateError extends Error {}

const MAX_UNZIPPED = 200 * 1024 * 1024
const CONTENT = /\{\{\s*TECH[_\s-]*SPEC[_\s-]*CONTENT\s*\}\}/i
const FRONT_HEADING = /history|revision|approv|distribution|contents|document (control|information)|sign[- ]?off|reviewer/i

// what TechGen fills in itself; every other {{KEY}} is asked from the AI
export const STANDARD_KEYS = ['TITLE', 'PROJECT_NAME', 'MODULE_NAME', 'APPLICATION_TYPE', 'DOCUMENT_REFERENCE', 'VERSION', 'DOCUMENT_STATUS', 'AUTHOR', 'DATE', 'TECH_SPEC_CONTENT']

// "Version: 1.0" lines on the cover
const LABELS = [
  ['Document Reference', 'DOCUMENT_REFERENCE'],
  ['Document Status', 'DOCUMENT_STATUS'],
  ['Version', 'VERSION'],
  ['Author', 'AUTHOR'],
  ['Last Revision Date', 'DATE'],
  ['Date Created', 'DATE'],
  ['Date Printed', 'DATE'],
  ['Date', 'DATE'],
  ['Project Name', 'PROJECT_NAME'],
  ['Project', 'PROJECT_NAME'],
  ['Module Name', 'MODULE_NAME'],
  ['Module', 'MODULE_NAME'],
  ['Application Type', 'APPLICATION_TYPE'],
]

export const keyOf = (s) =>
  String(s ?? '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()

// characters XML 1.0 does not allow would make Word refuse the file
const escapeXml = (s) =>
  String(s ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

// ------------------------------------------------------------------ reading XML

/** The direct child elements of an XML fragment, as strings (nested elements stay inside their parent). */
export function childrenOf(xml) {
  const out = []
  const tag = /<!--[\s\S]*?-->|<(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^"'>])*?)(\/?)>/g
  let depth = 0
  let start = 0
  for (let m; (m = tag.exec(xml)); ) {
    if (!m[2]) continue
    if (m[1]) {
      if (--depth === 0) out.push(xml.slice(start, tag.lastIndex))
    } else {
      if (depth === 0) start = m.index
      if (m[4]) {
        if (depth === 0) out.push(m[0])
      } else depth++
    }
  }
  return out
}

const inner = (xml) => xml.slice(xml.indexOf('>') + 1, xml.lastIndexOf('</'))
const isP = (xml) => /^<w:p[\s>]/.test(xml)
const isTable = (xml) => /^<w:tbl[\s>]/.test(xml)
const textOfXml = (xml) =>
  decodeEntities([...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(?:tab|br)\s*\/>/g)].map((m) => m[1] ?? ' ').join(''))
    .replace(/\s+/g, ' ')
    .trim()
const child = (xml, name) => childrenOf(inner(xml)).find((c) => new RegExp(`^<${name}[\\s/>]`).test(c)) ?? ''
const styleOf = (xml) => /<w:pStyle\s[^>]*w:val="([^"]+)"/.exec(xml)?.[1] ?? ''
const isTocLine = (text) => /^\d+(\.\d+)*\.?\s+.+\s+\d+$/.test(text) || /(\.{3,}|…).*\d+$/.test(text)
const plainHeading = (text) =>
  text
    .replace(/^\d+(\.\d+)*\.?\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()

/** The style ids of "heading 1" to "heading 4": their names are the same in every language of Word. */
function headingStyles(stylesXml) {
  const out = {}
  for (const m of String(stylesXml ?? '').matchAll(/<w:style\s[^>]*>[\s\S]*?<\/w:style>/g)) {
    const level = /<w:name\s[^>]*w:val="heading ([1-4])"/i.exec(m[0])?.[1]
    const id = /w:styleId="([^"]+)"/.exec(m[0])?.[1]
    if (level && id) out[level] = { id, numbered: /<w:numPr>/.test(m[0]) }
  }
  return out
}

function openTemplate(buffer) {
  let files
  let size = 0
  try {
    files = unzipSync(new Uint8Array(buffer), {
      filter: (f) => {
        size += f.originalSize
        if (size > MAX_UNZIPPED) throw new TemplateError('This Word file is too large')
        return true
      },
    })
  } catch (e) {
    if (e instanceof TemplateError) throw e
    throw new TemplateError('This is not a Word file (.docx). An old .doc file has to be saved as .docx first.')
  }
  if (!files['word/document.xml']) throw new TemplateError('This file is not a Word document (.docx)')
  const xml = strFromU8(files['word/document.xml'])
  const open = /<w:body(?:\s[^>]*)?>/.exec(xml)
  const end = xml.lastIndexOf('</w:body>')
  if (!open || end < 0) throw new TemplateError('This Word document has no body')
  const from = open.index + open[0].length
  const all = childrenOf(xml.slice(from, end))
  const sectPr = all.length && /^<w:sectPr[\s>/]/.test(all.at(-1)) ? all.pop() : ''
  const styles = headingStyles(files['word/styles.xml'] && strFromU8(files['word/styles.xml']))
  return { files, before: xml.slice(0, from), after: xml.slice(end), children: all, sectPr, styles }
}

// ------------------------------------------------------------------ what is in the template

function headingsOf(children, styles) {
  const levels = new Map(Object.entries(styles).map(([level, s]) => [s.id, Number(level)]))
  const found = []
  const guessed = []
  children.forEach((c, index) => {
    if (!isP(c)) return
    const text = textOfXml(c)
    const title = plainHeading(text)
    if (title.length < 3 || title.length > 160 || title.includes('{{') || isTocLine(text)) return
    const level = levels.get(styleOf(c))
    if (level) found.push({ index, title, level })
    else if (title.split(' ').length <= 12 && !/[:.;,]$/.test(title) && !/:\s/.test(title) && (/<w:b\s*\/>/.test(c) || /^\d+(\.\d+)*\.?\s+\S/.test(text)))
      guessed.push({ index, title, level: /^\d+\.\d+/.test(text) ? 2 : 1 })
  })
  return found.length ? found : guessed
}

/** Where the generated body goes, and whether what follows in the template is kept. */
function bodyStart(children, headings) {
  const marker = children.findIndex((c) => isP(c) && CONTENT.test(textOfXml(c)))
  if (marker >= 0) return { index: marker, keepFrom: marker + 1 }

  // the table of contents: a field (possibly inside a content control), or typed by hand under its title
  let toc = children.findIndex((c) => /<w:instrText[^>]*>\s*TOC\b/.test(c) || /w:instr="\s*TOC\b/.test(c))
  let end = -1
  if (toc >= 0) {
    let depth = 0
    for (end = toc; end < children.length; end++) {
      depth += (children[end].match(/w:fldCharType="begin"/g) ?? []).length - (children[end].match(/w:fldCharType="end"/g) ?? []).length
      if (depth <= 0) break
    }
  } else toc = end = children.findIndex((c) => /^(table of )?contents$/i.test(plainHeading(textOfXml(c))))
  if (toc >= 0) {
    const i = children.findIndex((c, n) => n > end && isP(c) && textOfXml(c) && !isTocLine(textOfXml(c)))
    if (i >= 0) return { index: i, keepFrom: children.length }
    return { index: children.length, keepFrom: children.length }
  }
  // the cover title is often styled as a heading too: a heading in front of other headings with nothing between is fine
  const first = headings.find((h) => !FRONT_HEADING.test(h.title))
  if (first) return { index: first.index, keepFrom: children.length }
  return { index: children.length, keepFrom: children.length, pageBreak: children.some((c) => textOfXml(c) || isTable(c)) }
}

const tableRows = (xml) => childrenOf(inner(xml)).filter((c) => /^<w:tr[\s>]/.test(c))
const rowCells = (xml) => childrenOf(inner(xml)).filter((c) => /^<w:tc[\s>]/.test(c))
const isOpen = (text) => !text || /^[<[{(].*[>\]})]$/.test(text) || /^(tbd|tbc|xx+|n\/?a|-+|…|\.{3})$/i.test(text)

/** A table with labels in the first column ("Project | ...") or one with a header row. */
function tableKind(rows) {
  const t = rows.map((r) => rowCells(r).map(textOfXml))
  return t.length && t.every((r) => r.length === 2 && r[0]) && (isOpen(t[0][1]) || /:$/.test(t[0][0])) ? 'labels' : 'header'
}

const frontTables = (children, until) =>
  children
    .slice(0, until)
    .map((xml, index) => ({ xml, index }))
    .filter((c) => isTable(c.xml) && !CONTENT.test(textOfXml(c.xml)))

const placeholdersIn = (text) => [...text.matchAll(/\{\{\s*([A-Za-z0-9_ -]{1,60}?)\s*\}\}/g)].map((m) => keyOf(m[1]))
const partsWithText = (files) => Object.keys(files).filter((n) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(n))

/** What the AI has to know about the template (stored with it). Throws TemplateError when the file is not usable. */
export function analyseTemplate(buffer) {
  const t = openTemplate(buffer)
  const headings = headingsOf(t.children, t.styles)
  const start = bodyStart(t.children, headings)
  const body = headings.filter((h) => h.index >= start.index && !FRONT_HEADING.test(h.title))
  const sections = []
  const seen = new Set()
  const path = []
  for (const h of body) {
    // the same heading twice in one chapter is a repeated sample; in another chapter ("Mapping" of each interface) it counts
    path.length = h.level - 1
    const key = [...path, h.title].join('\n')
    path[h.level - 1] = h.title
    if (seen.has(key)) continue
    seen.add(key)
    const stop = headings.find((n) => n.index > h.index)?.index ?? t.children.length
    const table = t.children.slice(h.index, stop).find(isTable)
    const columns = table ? rowCells(tableRows(table)[0] ?? '<w:tr></w:tr>').map(textOfXml).filter(Boolean) : []
    sections.push({ title: h.title, level: h.level, ...(columns.length && { columns }) })
  }
  const tables = frontTables(t.children, start.index).map(({ xml, index }, tableIndex) => {
    const rows = tableRows(xml)
    const kind = tableKind(rows)
    const heading = headings.findLast((h) => h.index < index)?.title ?? ''
    return kind === 'labels'
      ? { tableIndex, heading, kind, labels: rows.map((r) => textOfXml(rowCells(r)[0])) }
      : { tableIndex, heading, kind, columns: rows.length ? rowCells(rows[0]).map(textOfXml) : [] }
  })
  const text = partsWithText(t.files).map((n) => childrenOf(strFromU8(t.files[n]).replace(/<\?xml[^>]*\?>/, '')).map(textOfXml).join(' ')).join(' ')
  const placeholders = [...new Set(placeholdersIn(text))].filter((k) => k && !STANDARD_KEYS.includes(k))
  return { sections: sections.slice(0, 150), tables: tables.slice(0, 20), placeholders: placeholders.slice(0, 60) }
}

// ------------------------------------------------------------------ writing

const textRun = (text, rPr = '') =>
  text
    .split('\n')
    .map((line) => `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`)
    .join('<w:r><w:br/></w:r>')

const runsXml = (runs) =>
  runs
    .map((r) => {
      const props = `${r.code ? '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>' : ''}${r.bold ? '<w:b/>' : ''}${r.italic ? '<w:i/>' : ''}`
      return textRun(r.text, props && `<w:rPr>${props}</w:rPr>`)
    })
    .join('')

const PLAIN_HEADING = { 1: ['32', '203864'], 2: ['28', '1F4E79'], 3: ['24', '244061'], 4: ['22', '244061'] }

function headingXml(block, level, styles) {
  const l = Math.min(4, Math.max(1, level))
  const style = styles[l]
  if (style) return `<w:p><w:pPr><w:pStyle w:val="${style.id}"/></w:pPr>${textRun(style.numbered ? plainHeading(block.text) : block.text)}</w:p>`
  const [size, color] = PLAIN_HEADING[l]
  return `<w:p><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${l - 1}"/></w:pPr>${textRun(block.text, `<w:rPr><w:b/><w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr>`)}</w:p>`
}

function tableXml(rows) {
  const cols = Math.max(...rows.map((r) => r.reduce((n, c) => n + c.span, 0)))
  const width = Math.floor(9000 / cols)
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join('')
  const cell = (c) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width * c.span}" w:type="dxa"/>${c.span > 1 ? `<w:gridSpan w:val="${c.span}"/>` : ''}${c.header ? '<w:shd w:val="clear" w:color="auto" w:fill="F3F6FA"/>' : ''}</w:tcPr><w:p><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr>${textRun(c.text, c.header ? '<w:rPr><w:b/></w:rPr>' : '')}</w:p></w:tc>`
  const row = (r, i) => {
    const missing = cols - r.reduce((n, c) => n + c.span, 0)
    const header = i === 0 && r.every((c) => c.header) ? '<w:trPr><w:tblHeader/></w:trPr>' : ''
    return `<w:tr>${header}${r.map(cell).join('')}${cell({ text: '', span: 1 }).repeat(Math.max(0, missing))}</w:tr>`
  }
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(cols)}</w:tblGrid>${rows.map(row).join('')}</w:tbl><w:p><w:pPr><w:spacing w:after="120"/></w:pPr></w:p>`
}

function bodyXml(html, { styles, hasCover }) {
  let blocks = blocksOf(html)
  // the cover has the title already; the main sections (h2) then become "Heading 1", as in the template
  const top = blocks[0]?.type === 'heading' && blocks[0].level === 1 && blocks.slice(1).some((b) => b.type === 'heading' && b.level === 2)
  const shift = top && hasCover ? 1 : 0
  if (shift) blocks = blocks.slice(1)
  const list = (b, mark) => `<w:p><w:pPr><w:spacing w:after="80"/><w:ind w:left="${360 + 360 * b.level}" w:hanging="360"/></w:pPr>${textRun(`${mark} `)}${runsXml(b.runs)}</w:p>`
  return blocks
    .map((b) => {
      if (b.type === 'heading') return headingXml(b, b.level - shift, styles)
      if (b.type === 'bullet') return list(b, '•')
      if (b.type === 'numbered') return list(b, `${b.number}.`)
      if (b.type === 'code')
        return `<w:p><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F7F7F7"/><w:spacing w:before="120" w:after="120"/></w:pPr>${textRun(b.text, '<w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="18"/></w:rPr>')}</w:p>`
      if (b.type === 'table') return tableXml(b.rows)
      return `<w:p><w:pPr><w:spacing w:after="120"/></w:pPr>${runsXml(b.runs)}</w:p>`
    })
    .join('')
}

/** {{KEY}} in every paragraph, also when Word split it over several runs. Unknown keys stay as they are. */
function fillPlaceholders(xml, values) {
  const put = (s) => s.replace(/\{\{\s*([A-Za-z0-9_ -]{1,60}?)\s*\}\}/g, (all, key) => values[keyOf(key)] ?? all)
  // a paragraph without another paragraph inside (a text box holds its own)
  return xml.replace(/<w:p(?:\s[^>]*)?>(?:(?!<w:p[\s>])[\s\S])*?<\/w:p>/g, (p) => {
    const parts = [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => decodeEntities(m[1]))
    const whole = parts.join('')
    if (!whole.includes('{{') || put(whole) === whole) return p
    // texts whose placeholders are complete are replaced in place (keeps the formatting around them)
    const single = parts.map(put)
    const ok = single.join('') === put(whole)
    let n = 0
    return p.replace(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g, () => {
      const text = ok ? single[n] : n === 0 ? put(whole) : ''
      n++
      return `<w:t xml:space="preserve">${escapeXml(text)}</w:t>`
    })
  })
}

/** "Version: 0.1" on the cover gets the value; a line with a picture or a text box is left alone. */
function fillLabel(p, values) {
  if (!isP(p) || /<w:(drawing|pict|object|txbxContent)[\s>]/.test(p)) return p
  const text = textOfXml(p)
  for (const [label, key] of LABELS) {
    const m = new RegExp(`^(${label}\\s*[:：])\\s*(.*)$`, 'i').exec(text)
    if (!m) continue
    if (!values[key]) return p
    return `<w:p>${child(p, 'w:pPr')}${textRun(`${m[1]} ${values[key]}`, /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(p.replace(/<w:pPr>[\s\S]*?<\/w:pPr>/, ''))?.[0] ?? '')}</w:p>`
  }
  return p
}

const cellWith = (tc, text) => {
  const p = childrenOf(inner(tc)).find(isP) ?? '<w:p></w:p>'
  const full = /\/>$/.test(p) ? '<w:p></w:p>' : p
  const pPr = child(full, 'w:pPr')
  const rPr = /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(full.replace(pPr, ''))?.[0] ?? ''
  return `<w:tc>${child(tc, 'w:tcPr')}<w:p>${pPr}${textRun(String(text ?? ''), rPr)}</w:p></w:tc>`
}
const rowWith = (tr, cells) => `<w:tr>${child(tr, 'w:trPr')}${cells.join('')}</w:tr>`

/** Fills a table of the template, in its own look. rows: [label, value] pairs, or the cells under the header row. */
function fillTable(xml, rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((r) => Array.isArray(r) && r.some((c) => String(c ?? '').trim()))
  const old = tableRows(xml)
  if (!list.length || !old.length) return xml
  const first = xml.indexOf(old[0])
  const last = xml.lastIndexOf(old.at(-1)) + old.at(-1).length
  let next
  if (tableKind(old) === 'labels') {
    const values = new Map(list.map((r) => [keyOf(r[0]), r[1]]))
    next = old.map((r) => {
      const [a, b] = rowCells(r)
      const value = values.get(keyOf(textOfXml(a)))
      return value && isOpen(textOfXml(b)) ? rowWith(r, [a, cellWith(b, value)]) : r
    })
  } else {
    const model = old[1] ?? old[0]
    const cells = rowCells(model)
    next = [old[0], ...list.slice(0, 50).map((r) => rowWith(model, cells.map((c, i) => cellWith(c, r[i]))))]
  }
  return xml.slice(0, first) + next.join('') + xml.slice(last)
}

/**
 * The finished Word document.
 * @param {Buffer|Uint8Array} buffer  the template
 * @param {{html: string, values: object, tables?: {tableIndex: number, rows: string[][]}[]}} content
 *   values: KEY -> text for {{KEY}} and the cover lines
 */
export function fillTemplate(buffer, { html, values = {}, tables = [] }) {
  const t = openTemplate(buffer)
  const start = bodyStart(t.children, headingsOf(t.children, t.styles))
  const texts = Object.fromEntries(Object.entries(values).filter(([k, v]) => k !== 'TECH_SPEC_CONTENT' && v != null).map(([k, v]) => [keyOf(k), String(v)]))

  let front = t.children.slice(0, start.index)
  const hasCover = front.some((c) => textOfXml(c))
  frontTables(front, front.length).forEach(({ xml, index }, tableIndex) => {
    front[index] = fillTable(xml, tables.find((x) => Number(x?.tableIndex) === tableIndex)?.rows)
  })
  front = front.map((c) =>
    fillLabel(c, texts)
      // Word renews the table of contents when the document is opened
      .replace(/<w:fldChar ([^>]*w:fldCharType="begin"[^>]*?)(\/?)>(?=(?:(?!<w:fldChar)[\s\S])*?<w:instrText[^>]*>\s*TOC\b)/, (all, attrs, end) => (/w:dirty=/.test(attrs) ? all : `<w:fldChar ${attrs.trim()} w:dirty="true"${end}>`)),
  )
  const pageBreak = start.pageBreak ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : ''
  const rest = t.children.slice(start.keepFrom)
  const document =
    fillPlaceholders(t.before + front.join(''), texts) + pageBreak + bodyXml(html, { styles: t.styles, hasCover }) + fillPlaceholders(rest.join(''), texts) + t.sectPr + t.after
  for (const name of partsWithText(t.files)) if (name !== 'word/document.xml') t.files[name] = strToU8(fillPlaceholders(strFromU8(t.files[name]), texts))
  t.files['word/document.xml'] = strToU8(document)
  return Buffer.from(zipSync(t.files))
}
