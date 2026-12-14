// The customer's Word template. analyseTemplate() finds out what is in it: the headings the specification should follow,
// the tables in front of the body (change history, approvals) and {{PLACEHOLDERS}}. fillTemplate() writes the
// specification into a copy: cover, header, footer, logo and styles stay, the sample body is replaced.
//
// Where the body starts: at a {{TECH_SPEC_CONTENT}} paragraph if the template has one (what follows it is kept),
// otherwise after the table of contents, otherwise at the first heading, otherwise at the end.
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'
import { blocksOf, decodeEntities } from './html.js'
import { norm } from './sections.js'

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

/**
 * The paragraph and table styles of the template by their name ("heading 1", "toc 2", "list bullet"): the names are the
 * same in every language of Word, the ids are not. heading: the styles of "heading 1" to "heading 4" by level.
 */
function stylesOf(stylesXml) {
  const byName = {}
  let normal = ''
  for (const m of String(stylesXml ?? '').matchAll(/<w:style\s[^>]*>[\s\S]*?<\/w:style>/g)) {
    const open = /^<w:style\s[^>]*>/.exec(m[0])[0]
    const id = /w:styleId="([^"]+)"/.exec(open)?.[1]
    const name = /<w:name\s[^>]*w:val="([^"]+)"/.exec(m[0])?.[1]?.toLowerCase()
    if (!id || !name) continue
    const type = /w:type="(\w+)"/.exec(open)?.[1] ?? 'paragraph'
    if (type === 'paragraph' && /w:default="(1|true)"/.test(open)) normal = id
    byName[`${type}:${name}`] = { id, numbered: /<w:numPr>/.test(m[0]) && !/<w:numId\s[^>]*w:val="0"/.test(m[0]) }
  }
  const heading = {}
  for (const level of [1, 2, 3, 4]) if (byName[`paragraph:heading ${level}`]) heading[level] = byName[`paragraph:heading ${level}`]
  return { byName, normal, heading }
}

/** A table of contents field in this XML, also when Word split its instruction over several runs. */
const hasTocField = (xml) =>
  /w:instr="\s*TOC\b/.test(xml) || /(^|\s)TOC(\s|$)/.test([...xml.matchAll(/<w:instrText[^>]*>([^<]*)<\/w:instrText>/g)].map((m) => m[1]).join(''))

/**
 * Content controls around blocks (a whole chapter, a table, the body) are taken off, so that their headings and tables
 * count like any other paragraph; the one around the table of contents stays.
 */
function flatten(children) {
  return children.flatMap((c) => {
    if (!/^<w:sdt[\s>]/.test(c) || hasTocField(c) || /<w:docPartGallery\s[^>]*w:val="Table of Contents"/.test(c)) return [c]
    const content = child(c, 'w:sdtContent')
    const inside = /^<w:sdtContent[\s>]/.test(content) && !/\/>$/.test(content) ? childrenOf(inner(content)) : []
    return inside.length ? flatten(inside) : [c]
  })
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
  const all = flatten(childrenOf(xml.slice(from, end)))
  const sectPr = all.length && /^<w:sectPr[\s>/]/.test(all.at(-1)) ? all.pop() : ''
  const styleInfo = stylesOf(files['word/styles.xml'] && strFromU8(files['word/styles.xml']))
  return { files, before: xml.slice(0, from), after: xml.slice(end), children: all, sectPr, styles: styleInfo.heading, styleInfo }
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

/**
 * The table of contents: a field (possibly inside a content control) from child "from" to child "to", or lines typed by
 * hand under its title (typed: true; "from" is the title, "to" its last line).
 */
function tocOf(children) {
  const from = children.findIndex(hasTocField)
  if (from >= 0) {
    let depth = 0
    let to = from
    for (; to < children.length; to++) {
      depth += (children[to].match(/w:fldCharType="begin"/g) ?? []).length - (children[to].match(/w:fldCharType="end"/g) ?? []).length
      if (depth <= 0) break
    }
    if (to >= children.length) {
      // a field that does not end properly: it ends with its last line, not with the document
      to = from
      while (to + 1 < children.length && isP(children[to + 1]) && (/PAGEREF|w:fldCharType="end"/.test(children[to + 1]) || isTocLine(textOfXml(children[to + 1])))) to++
    }
    return { from, to }
  }
  const title = children.findIndex((c) => /^(table of )?contents$/i.test(plainHeading(textOfXml(c))))
  if (title < 0) return null
  let to = title
  while (to + 1 < children.length && isP(children[to + 1]) && (!textOfXml(children[to + 1]) || isTocLine(textOfXml(children[to + 1])))) to++
  return { from: title, to, typed: true }
}

/** Where the generated body goes, and whether what follows in the template is kept. */
function bodyStart(children, headings) {
  const marker = children.findIndex((c) => isP(c) && CONTENT.test(textOfXml(c)))
  if (marker >= 0) return { index: marker, keepFrom: marker + 1 }

  const { from: toc, to: end } = tocOf(children) ?? { from: -1, to: -1 }
  if (toc >= 0) {
    const i = children.findIndex((c, n) => n > end && isP(c) && textOfXml(c) && !isTocLine(textOfXml(c)))
    // a change history or the approvals right after the contents belong to the front pages
    const front = headings.find((h) => h.index === i && FRONT_HEADING.test(h.title))
    const next = front && headings.find((h) => h.index > i && !FRONT_HEADING.test(h.title))
    if (next) return { index: next.index, keepFrom: children.length }
    if (i >= 0) return { index: i, keepFrom: children.length }
    return { index: children.length, keepFrom: children.length }
  }
  // the cover title is often styled as a heading too: a heading in front of other headings with nothing between is fine
  const first = headings.find((h) => !FRONT_HEADING.test(h.title))
  if (first) return { index: first.index, keepFrom: children.length }
  return { index: children.length, keepFrom: children.length, pageBreak: children.some((c) => textOfXml(c) || isTable(c)) }
}

const UNKNOWN = /^(-+|n\/?a|tbd|tbc|to be (confirmed|defined)|not (specified|given|known|available)\b.*)\.?$/i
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

/**
 * A table in a section of the body: row labels in the first column (with or without a header row above them), or a
 * header row. A cell that holds a table of its own counts as open.
 */
function tableInfo(xml) {
  const rows = tableRows(xml).map((r) => rowCells(r).map((c) => (/<w:tbl[\s>]/.test(c) ? '' : textOfXml(c))))
  const labelled = (r) => r.length >= 2 && !!r[0] && r.slice(1).every(isOpen)
  if (rows.length && rows.every(labelled)) return { kind: 'labels', labels: rows.map((r) => r[0]) }
  const [head = [], ...rest] = rows
  if (rest.length && head.every(Boolean) && rest.every(labelled)) return { kind: 'labels', columns: head, labels: rest.map((r) => r[0]) }
  return { kind: 'header', columns: head.filter(Boolean) }
}

/** A short line right before a table ("Mapping", "Script") is its caption. */
function captionBefore(children, index, from) {
  for (let i = index - 1; i > from; i--) {
    const c = children[i]
    if (!isP(c)) return null
    const text = textOfXml(c)
    if (!text) continue
    const ok = /caption/i.test(styleOf(c)) ? text.length <= 80 : text.length <= 40 && text.split(' ').length <= 5 && !/^[<[{(]/.test(text) && !/[.;,]$/.test(text)
    return ok ? { index: i, text: text.replace(/\s*:$/, '') } : null
  }
  return null
}

/** The sections of the sample body with the tables each one holds (and the XML of those, to fill them in place). */
function bodySections(children, headings, start) {
  return headings
    .filter((h) => h.index >= start.index && h.index < start.keepFrom && !FRONT_HEADING.test(h.title))
    .map((h) => {
      const stop = Math.min(headings.find((n) => n.index > h.index)?.index ?? children.length, start.keepFrom)
      const tables = []
      const captions = new Set()
      for (let i = h.index + 1; i < stop; i++) {
        if (!isTable(children[i])) continue
        const caption = captionBefore(children, i, h.index)
        if (caption) captions.add(caption.index)
        tables.push({ xml: children[i], captionXml: caption ? children[caption.index] : '', caption: caption?.text ?? '', ...tableInfo(children[i]) })
      }
      // what the template says under the heading ("<Describe the purpose of the interface.>"): what belongs there
      let hint = ''
      for (let i = h.index + 1; i < stop && hint.length < 300; i++) if (isP(children[i]) && !captions.has(i)) hint += ` ${textOfXml(children[i])}`
      hint = hint.replace(/\s+/g, ' ').trim()
      return { title: h.title, level: h.level, norm: norm(h.title), tables, hint: hint.length > 300 ? `${hint.slice(0, 297)}...` : hint }
    })
}

const placeholdersIn = (text) => [...text.matchAll(/\{\{\s*([A-Za-z0-9_ -]{1,60}?)\s*\}\}/g)].map((m) => keyOf(m[1]))
const partsWithText = (files) => Object.keys(files).filter((n) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(n))

/** What the AI has to know about the template (stored with it). Throws TemplateError when the file is not usable. */
export function analyseTemplate(buffer) {
  const t = openTemplate(buffer)
  const headings = headingsOf(t.children, t.styles)
  const start = bodyStart(t.children, headings)
  const sections = []
  const seen = new Set()
  const path = []
  const cut = (list) => list.slice(0, 25).map((x) => x.slice(0, 60))
  for (const h of bodySections(t.children, headings, start)) {
    // the same heading twice in one chapter is a repeated sample; in another chapter ("Mapping" of each interface) it counts
    path.length = h.level - 1
    const key = [...path, h.title].join('\n')
    path[h.level - 1] = h.title
    if (seen.has(key)) continue
    seen.add(key)
    const tables = h.tables.slice(0, 8).map((x) => ({
      ...(x.caption && { caption: x.caption }),
      kind: x.kind,
      ...(x.columns?.length && { columns: cut(x.columns) }),
      ...(x.labels?.length && { labels: cut(x.labels) }),
    }))
    sections.push({ title: h.title, level: h.level, ...(h.hint && { hint: h.hint }), ...(tables.length && { tables }) })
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

// ------------------------------------------------------------------ the look of the template

const PLAIN_HEADING = { 1: ['32', '203864'], 2: ['28', '1F4E79'], 3: ['24', '244061'], 4: ['22', '244061'] }
const TYPED_NUMBER = /^(\d+(?:\.\d+)*)(\.?)\s+\S/

const firstRunProps = (p) => /<w:r(?:\s[^>]*)?>\s*(<w:rPr>[\s\S]*?<\/w:rPr>)\s*<w:t[\s>]/.exec(p)?.[1] ?? ''
/** The paragraph properties of a sample paragraph, without what belongs to that one paragraph only. */
const paragraphProps = (p) =>
  child(p, 'w:pPr')
    .replace(/<w:sectPr[\s>][\s\S]*?<\/w:sectPr>|<w:pPrChange[\s>][\s\S]*?<\/w:pPrChange>|<w:rPr>[\s\S]*?<\/w:rPr>|<w:rPr\/>/g, '')
    .replace(/<w:pPr\/>/, '')
const hasNumbering = (pPr, style) => (/<w:numPr>/.test(pPr) ? !/<w:numId\s[^>]*w:val="0"/.test(pPr) : !!style?.numbered)

/**
 * How the template writes headings, tables and lists, taken from its own sample paragraphs, so that the generated part
 * looks like the rest of the document: the same styles, numbering, spacing and table design.
 */
function lookOf(t, start, headings) {
  const ids = new Map(Object.values(t.styleInfo.byName).map((s) => [s.id, s]))
  const sample = headings.filter((h) => h.index >= start.index && h.index < start.keepFrom)
  const any = headings.filter((h) => !FRONT_HEADING.test(h.title))
  const heading = {}
  for (const level of [1, 2, 3, 4]) {
    const h = sample.find((x) => x.level === level) ?? any.find((x) => x.level === level)
    if (!h) continue
    const p = t.children[h.index]
    const pPr = paragraphProps(p)
    const style = ids.get(styleOf(p))
    const auto = hasNumbering(pPr, style)
    const typed = !auto && TYPED_NUMBER.exec(textOfXml(p))
    heading[level] = { pPr, rPr: firstRunProps(p), numbering: auto ? 'auto' : typed ? 'typed' : '', dot: typed?.[2] ?? '' }
  }
  const tables = t.children.map((c, index) => ({ c, index })).filter((x) => isTable(x.c))
  const sampleTable = (tables.find((x) => x.index >= start.index && x.index < start.keepFrom) ?? tables.find((x) => tableKind(tableRows(x.c)) === 'header'))?.c
  let table = null
  if (sampleTable) {
    const rows = tableRows(sampleTable)
    const head = rowCells(rows[0] ?? '')[0] ?? ''
    const body = rowCells(rows[1] ?? '')[0] ?? ''
    const cellP = (tc) => childrenOf(inner(tc)).find(isP) ?? ''
    table = {
      tblPr: fullWidth(child(sampleTable, 'w:tblPr')),
      headShd: /<w:shd\s[^>]*\/>/.exec(child(head, 'w:tcPr'))?.[0] ?? '',
      headPPr: paragraphProps(cellP(head)),
      headRPr: firstRunProps(cellP(head)),
      // the text of a sample row is often a hint in grey or italics: only its paragraph is taken
      bodyPPr: paragraphProps(cellP(body)),
    }
  }
  const list = (name) => t.styleInfo.byName[`paragraph:${name}`]
  return { heading, table, bullet: [list('list bullet'), list('list bullet 2'), list('list bullet 3')], width: textWidth(t.sectPr) }
}

/** The properties of a sample table, as wide as the page. The order of the elements matters to Word. */
function fullWidth(tblPr) {
  const width = '<w:tblW w:w="5000" w:type="pct"/>'
  const xml = (tblPr || '<w:tblPr></w:tblPr>').replace(/<w:tblPr\/>/, '<w:tblPr></w:tblPr>').replace(/<w:tblPrChange[\s>][\s\S]*?<\/w:tblPrChange>/, '')
  if (/<w:tblW\s[^>]*\/>/.test(xml)) return xml.replace(/<w:tblW\s[^>]*\/>/, width)
  const next = /<w:(jc|tblCellSpacing|tblInd|tblBorders|shd|tblLayout|tblCellMar|tblLook|tblCaption|tblDescription)[\s/>]|<\/w:tblPr>/.exec(xml)
  return xml.slice(0, next.index) + width + xml.slice(next.index)
}

/** The width of the text on the page, for the right tab of the page numbers in the table of contents. */
function textWidth(sectPr) {
  const page = Number(/<w:pgSz\s[^>]*w:w="(\d+)"/.exec(sectPr)?.[1] ?? 11906)
  const left = Number(/<w:pgMar\s[^>]*w:left="(\d+)"/.exec(sectPr)?.[1] ?? 1440)
  const right = Number(/<w:pgMar\s[^>]*w:right="(\d+)"/.exec(sectPr)?.[1] ?? 1440)
  return Math.max(3000, page - left - right)
}

/**
 * Styles the document needs and the template does not define: Word shows only headings with a heading style in the
 * table of contents, and an entry looks right only with its "toc N" style.
 */
function addStyles(t, levels) {
  const name = 'word/styles.xml'
  if (!t.files[name]) return
  const { byName, normal } = t.styleInfo
  const taken = new Set(Object.values(byName).map((s) => s.id))
  const basedOn = normal ? `<w:basedOn w:val="${normal}"/><w:next w:val="${normal}"/>` : ''
  let added = ''
  for (const level of levels.heading) {
    if (t.styleInfo.heading[level] || taken.has(`Heading${level}`)) continue
    const [size, color] = PLAIN_HEADING[level]
    added += `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/>${basedOn}<w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr></w:style>`
    t.styleInfo.heading[level] = { id: `Heading${level}`, numbered: false }
  }
  for (const level of levels.toc) {
    if (byName[`paragraph:toc ${level}`] || taken.has(`TOC${level}`)) continue
    added += `<w:style w:type="paragraph" w:styleId="TOC${level}"><w:name w:val="toc ${level}"/>${basedOn}<w:uiPriority w:val="39"/><w:unhideWhenUsed/><w:pPr><w:spacing w:after="100"/><w:ind w:left="${(level - 1) * 220}"/></w:pPr></w:style>`
    byName[`paragraph:toc ${level}`] = { id: `TOC${level}`, numbered: false }
  }
  if (added) t.files[name] = strToU8(strFromU8(t.files[name]).replace(/<\/w:styles>\s*$/, `${added}</w:styles>`))
}

/** Word asks to update the fields when the document is opened: the table of contents then gets its page numbers. */
function askToUpdateFields(files) {
  const name = 'word/settings.xml'
  if (!files[name]) return
  const xml = strFromU8(files[name])
  if (/<w:updateFields\s/.test(xml)) return
  // its place in the order of the settings
  const after = /<w:(hdrShapeDefaults|footnotePr|endnotePr|compat|docVars|rsids|attachedSchema|themeFontLang|clrSchemeMapping|doNotIncludeSubdocsInStats|doNotAutoCompressPictures|forceUpgrade|captions|readModeInkLockDown|smartTagType|schemaLibrary|shapeDefaults|doNotEmbedSmartTags|decimalSymbol|listSeparator)[\s/>]|<m:mathPr[\s>]|<\/w:settings>/.exec(xml)
  if (after) files[name] = strToU8(xml.slice(0, after.index) + '<w:updateFields w:val="true"/>' + xml.slice(after.index))
}

// ------------------------------------------------------------------ writing

const textRun = (text, rPr = '') =>
  text
    .split('\n')
    .map((line) => `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`)
    .join('<w:r><w:br/></w:r>')

const runsXml = (runs, base = '') =>
  runs
    .map((r) => {
      const props = `${r.code ? '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>' : ''}${r.bold ? '<w:b/>' : ''}${r.italic ? '<w:i/>' : ''}`
      return textRun(r.text, props ? `<w:rPr>${props}</w:rPr>` : base)
    })
    .join('')

const bookmarkStart = (b) => `<w:bookmarkStart w:id="${b.id}" w:name="${b.name}"/>`
const bookmarkEnd = (b) => `<w:bookmarkEnd w:id="${b.id}"/>`

/** Heading numbers as Word counts them: "2", "2.1", "2.1.3". */
function counter() {
  const n = [0, 0, 0, 0]
  return (level) => {
    n[level - 1]++
    n.fill(0, level)
    return n.slice(0, level).map((x) => x || 1).join('.')
  }
}

function headingXml(title, level, look, styles, number, mark) {
  const own = look.heading[level]
  const style = styles[level]
  const shown = (own?.numbering === 'typed' ? `${number}${own.dot} ` : '') + title
  let pPr
  if (own) {
    pPr = own.pPr || '<w:pPr></w:pPr>'
    // a heading without a heading style needs its level for the table of contents
    if (!Object.values(styles).some((s) => s.id === styleOf(pPr)) && !/<w:outlineLvl\s/.test(pPr) && !/<w:(divId|cnfStyle)\s/.test(pPr))
      pPr = pPr.replace('</w:pPr>', `<w:outlineLvl w:val="${level - 1}"/></w:pPr>`)
  } else pPr = `<w:pPr><w:pStyle w:val="${style.id}"/></w:pPr>`
  return { xml: `<w:p>${pPr}${bookmarkStart(mark)}${textRun(shown, own?.rPr ?? '')}${bookmarkEnd(mark)}</w:p>`, shown }
}

function tableXml(rows, look) {
  const cols = Math.max(...rows.map((r) => r.reduce((n, c) => n + c.span, 0)))
  const width = Math.floor(look.width / cols)
  const own = look.table
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join('')
  const cell = (c) => {
    const shd = c.header ? (own ? own.headShd : '<w:shd w:val="clear" w:color="auto" w:fill="F3F6FA"/>') : ''
    const pPr = own ? (c.header ? own.headPPr : own.bodyPPr) : '<w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr>'
    const rPr = c.header ? (own ? own.headRPr || '<w:rPr><w:b/></w:rPr>' : '<w:rPr><w:b/></w:rPr>') : ''
    return `<w:tc><w:tcPr><w:tcW w:w="${width * c.span}" w:type="dxa"/>${c.span > 1 ? `<w:gridSpan w:val="${c.span}"/>` : ''}${shd}</w:tcPr><w:p>${pPr}${textRun(c.text, rPr)}</w:p></w:tc>`
  }
  const row = (r, i) => {
    const missing = cols - r.reduce((n, c) => n + c.span, 0)
    const header = i === 0 && r.every((c) => c.header) ? '<w:trPr><w:tblHeader/></w:trPr>' : ''
    return `<w:tr>${header}${r.map(cell).join('')}${cell({ text: '', span: 1 }).repeat(Math.max(0, missing))}</w:tr>`
  }
  let tblPr = own ? own.tblPr : `<w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${border}</w:tblBorders></w:tblPr>`
  // a sample table without a table style or borders of its own: lines as before
  if (!/<w:(tblStyle|tblBorders)[\s>]/.test(tblPr)) {
    const at = /<w:(shd|tblLayout|tblCellMar|tblLook|tblCaption|tblDescription)[\s/>]|<\/w:tblPr>/.exec(tblPr).index
    tblPr = `${tblPr.slice(0, at)}<w:tblBorders>${border}</w:tblBorders>${tblPr.slice(at)}`
  }
  return `<w:tbl>${tblPr}<w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(cols)}</w:tblGrid>${rows.map(row).join('')}</w:tbl><w:p><w:pPr><w:spacing w:after="120"/></w:pPr></w:p>`
}

/** The blocks of the body, with the levels the headings get in the template. */
function bodyBlocks(html, hasCover) {
  let blocks = blocksOf(html)
  const isH = (b, level) => b?.type === 'heading' && b.level === level
  if (!hasCover || !blocks.some((b) => isH(b, 2))) return blocks
  // the cover has the title already: the title (h1) goes, the main sections (h2) become "Heading 1", as in the template;
  // another h1 is a main section too
  if (isH(blocks[0], 1)) blocks = blocks.slice(1)
  return blocks.map((b) => (b.type === 'heading' ? { ...b, level: Math.min(4, Math.max(1, b.level - 1)) } : b))
}

const SPACER = '<w:p><w:pPr><w:spacing w:after="120"/></w:pPr></w:p>'
const tableKeys = (t) => [...(t.columns ?? []), ...(t.labels ?? [])].map(keyOf).filter(Boolean)

/** The table of the template section that a table of the text stands for: the same caption, or most of its labels and header. */
function templateTable(section, used, rows, caption) {
  if (!section) return null
  const have = new Set([...rows[0].map((c) => keyOf(c.text)), ...rows.map((r) => keyOf(r[0]?.text))].filter(Boolean))
  let best = null
  let top = 0
  for (const t of section.tables) {
    if (used.has(t)) continue
    const keys = tableKeys(t)
    const score = (caption && t.caption && norm(caption) === norm(t.caption) ? 1 : 0) + (keys.length ? keys.filter((k) => have.has(k)).length / keys.length : 0)
    if (score >= 0.5 && score > top) [best, top] = [t, score]
  }
  return best
}

/** values for n cells: what is too much goes into the last one */
const fit = (values, n) => (values.length > n ? [...values.slice(0, n - 1), values.slice(n - 1).filter(Boolean).join(' / ')] : values)
const hasTable = (xml) => /<w:tbl[\s>]/.test(inner(xml))

/**
 * A table of a section of the template, filled in place with a table of the text: label rows get their values (a value
 * that is not known leaves the cell as it is), a table with a header row gets the rows of the text under its header.
 */
function fillSectionTable(t, rows) {
  const head = (t.columns ?? []).map(keyOf)
  let data = rows.map((r) => r.map((c) => String(c.text ?? '').trim()))
  // the header row written again
  if (data.length && (rows[0].every((c) => c.header) || (head.length && data[0].filter((x) => head.includes(keyOf(x))).length >= Math.ceil(head.length / 2)))) data = data.slice(1)
  data = data.filter((r) => r.some(Boolean))
  const old = tableRows(t.xml)
  if (!data.length || !old.length) return t.xml
  const first = t.xml.indexOf(old[0])
  const last = t.xml.lastIndexOf(old.at(-1)) + old.at(-1).length
  let next
  if (t.kind === 'labels') {
    const values = new Map(data.map((r) => [keyOf(r[0]), r.slice(1)]))
    const done = new Set()
    next = old.map((r, i) => {
      const cells = rowCells(r)
      const key = keyOf(textOfXml(cells[0]))
      const v = !(i === 0 && t.columns) && values.get(key)
      if (!v) return r
      done.add(key)
      const put = fit(v, cells.length - 1)
      return rowWith(
        r,
        cells.map((c, n) => {
          const value = n ? put[n - 1] : ''
          return !value || UNKNOWN.test(value) || hasTable(c) || !isOpen(textOfXml(c)) ? c : cellWith(c, value)
        }),
      )
    })
    // a fact with a label the template does not have gets a row of its own
    const model = old.findLast((r, i) => !(i === 0 && t.columns) && !hasTable(r) && rowCells(r).length >= 2)
    if (model)
      for (const r of data) {
        if (!r[0] || done.has(keyOf(r[0])) || !r.slice(1).some((x) => x && !UNKNOWN.test(x))) continue
        const cells = rowCells(model)
        const put = fit(r.slice(1), cells.length - 1)
        next.push(rowWith(model, cells.map((c, n) => cellWith(c, n ? (put[n - 1] ?? '') : r[0]))))
      }
  } else {
    // the template has only its header row: the new rows look like it, without its shading and bold text
    const plain = !old[1]
    const model = old[1] ?? old[0]
    const cells = rowCells(model).map((c) => (plain ? c.replace(/<w:shd\s[^>]*\/>/, '') : c))
    next = [old[0], ...data.slice(0, 80).map((r) => rowWith(model, cells.map((c, n) => cellWith(c, fit(r, cells.length)[n] ?? '', plain)), plain))]
  }
  return t.xml.slice(0, first) + next.join('') + t.xml.slice(last)
}

/** @returns {{xml: string, headings: {level: number, text: string, mark: object}[]}} */
function bodyXml(blocks, { look, styles, count, marks, sections = [] }) {
  const headings = []
  // the section of the template being written, and the tables of the template already written
  let at = -1
  let pos = -1
  const done = new Set()
  const used = new Set()
  // the tables of a section that the text did not write stay as the template has them
  const rest = () =>
    (sections[at]?.tables ?? [])
      .filter((t) => !used.has(t))
      .map((t) => {
        used.add(t)
        return t.captionXml + t.xml + SPACER
      })
      .join('')
  const list = (b, mark) => {
    const style = mark === '•' && look.bullet[Math.min(3, b.level) - 1]
    if (style) return `<w:p><w:pPr><w:pStyle w:val="${style.id}"/></w:pPr>${style.numbered ? '' : textRun('• ')}${runsXml(b.runs)}</w:p>`
    return `<w:p><w:pPr><w:spacing w:after="80"/><w:ind w:left="${360 + 360 * b.level}" w:hanging="360"/></w:pPr>${textRun(`${mark} `)}${runsXml(b.runs)}</w:p>`
  }
  const xml = blocks
    .map((b, i) => {
      if (b.type === 'heading') {
        const before = rest()
        const n = norm(b.text)
        at = sections.findIndex((x, k) => k > pos && !done.has(k) && x.norm === n)
        if (at < 0) at = sections.findIndex((x, k) => !done.has(k) && x.norm === n)
        if (at >= 0) {
          done.add(at)
          pos = at
        }
        // a section of the template: its level in the template, whatever level the AI gave it
        if (at >= 0 && sections[at].level !== b.level) b = { ...b, level: sections[at].level }
        const own = look.heading[b.level]
        // Word or the template numbers the headings: a number the AI typed would be there twice
        const title = plainHeading(b.text)
        const mark = marks()
        const number = count(b.level)
        const h = headingXml(title, b.level, look, styles, number, mark)
        const auto = own ? own.numbering === 'auto' : !!styles[b.level]?.numbered
        // a typed number is part of the text already
        headings.push({ level: b.level, text: h.shown, number: auto ? number : '', mark })
        return before + h.xml
      }
      // the title of the section written again over its table
      if (b.type === 'paragraph' && blocks[i + 1]?.type === 'table' && blocks[i - 1]?.type === 'heading' && norm(b.text) === norm(blocks[i - 1].text)) return ''
      if (b.type === 'paragraph' && blocks[i + 1]?.type === 'table' && b.text.length <= 80) {
        // the caption of a table of the template comes with that table
        const t = templateTable(sections[at], used, blocks[i + 1].rows, b.text)
        if (t?.caption && norm(t.caption) === norm(b.text)) {
          blocks[i + 1] = { ...blocks[i + 1], match: t }
          return ''
        }
      }
      if (b.type === 'bullet') return list(b, '•')
      if (b.type === 'numbered') return list(b, `${b.number}.`)
      if (b.type === 'code')
        return `<w:p><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F7F7F7"/><w:spacing w:before="120" w:after="120"/></w:pPr>${textRun(b.text, '<w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="18"/></w:rPr>')}</w:p>`
      if (b.type === 'table') {
        const t = b.match ?? templateTable(sections[at], used, b.rows, '')
        if (!t) return tableXml(b.rows, look)
        used.add(t)
        return t.captionXml + fillSectionTable(t, b.rows) + SPACER
      }
      // the "Normal" style of the template
      return `<w:p>${runsXml(b.runs)}</w:p>`
    })
    .join('')
  return { xml: xml + rest(), headings }
}

// ------------------------------------------------------------------ the table of contents

const TOC_INSTR = ' TOC \\o "1-3" \\h \\z \\u '
const tocLevels = (instr) => {
  const m = /\\o\s+"(\d)-(\d)"/.exec(instr)
  return m ? [Number(m[1]), Number(m[2])] : [1, 3]
}

/**
 * One line of the table of contents: a link to the heading, and its page number (a field Word fills in).
 * own: the paragraph properties of the lines the template had, by level (their tab stops place number, text and page).
 */
function tocLine(h, look, byName, own, lead = '', tail = '') {
  const style = byName[`paragraph:toc ${h.level}`]
  const indent = (h.level - 1) * 220
  const tabs = `<w:tabs>${h.number ? `<w:tab w:val="left" w:pos="${indent + 440}"/>` : ''}<w:tab w:val="right" w:leader="dot" w:pos="${look.width}"/></w:tabs>`
  const pPr = own[h.level] ? own[h.level].replace('</w:pPr>', '<w:rPr><w:noProof/></w:rPr></w:pPr>') : `<w:pPr>${style ? `<w:pStyle w:val="${style.id}"/>` : `<w:ind w:left="${indent}"/>`}${tabs}<w:rPr><w:noProof/></w:rPr></w:pPr>`
  const r = (inside) => `<w:r><w:rPr><w:noProof/></w:rPr>${inside}</w:r>`
  const page = `${r('<w:tab/>')}${r('<w:fldChar w:fldCharType="begin"/>')}${r(`<w:instrText xml:space="preserve"> PAGEREF ${h.mark.name} \\h </w:instrText>`)}${r('<w:fldChar w:fldCharType="separate"/>')}${r('<w:t></w:t>')}${r('<w:fldChar w:fldCharType="end"/>')}`
  const number = h.number ? `${r(`<w:t xml:space="preserve">${escapeXml(h.number)}</w:t>`)}${r('<w:tab/>')}` : ''
  return `<w:p>${pPr}${lead}<w:hyperlink w:anchor="${h.mark.name}" w:history="1">${number}${r(`<w:t xml:space="preserve">${escapeXml(h.text)}</w:t>`)}${page}</w:hyperlink>${tail}</w:p>`
}

function tocLines(headings, instr, look, byName, own = {}) {
  const [from, to] = tocLevels(instr)
  const shown = headings.filter((h) => h.level >= from && h.level <= to)
  if (!shown.length) return ''
  const begin = `<w:r><w:fldChar w:fldCharType="begin" w:dirty="true"/></w:r><w:r><w:instrText xml:space="preserve">${escapeXml(instr)}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`
  const end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>'
  return shown.map((h, i) => tocLine(h, look, byName, own, i === 0 ? begin : '', i === shown.length - 1 ? end : '')).join('')
}

const runStart = (xml, at) => {
  let start = -1
  for (const m of xml.slice(0, at).matchAll(/<w:r[\s>]/g)) start = m.index
  return start
}
const paragraphStart = (xml, at) => {
  let start = -1
  for (const m of xml.slice(0, at).matchAll(/<w:p[\s>]/g)) start = m.index
  return start
}

/**
 * The table of contents of the template with the headings of the new document, so that it is complete even before Word
 * updates it (Protected View does not). Lines typed by hand become a real table of contents.
 */
function writeToc(front, toc, headings, look, byName) {
  if (!toc || toc.to >= front.length || !headings.length) return front
  if (toc.typed) {
    const lines = tocLines(headings, TOC_INSTR, look, byName)
    return lines ? [...front.slice(0, toc.from + 1), lines, ...front.slice(toc.to + 1)] : front
  }
  const xml = front.slice(toc.from, toc.to + 1).join('')
  const fields = [...xml.matchAll(/<w:fldChar\s[^>]*w:fldCharType="(begin|separate|end)"[^>]*>/g)]
  // the field whose instruction is TOC (Word may split the instruction over several runs) and its matching end
  const instrOf = (f) => {
    const stop = fields.find((g) => g.index > f.index)?.index ?? xml.length
    return [...xml.slice(f.index, stop).matchAll(/<w:instrText[^>]*>([^<]*)<\/w:instrText>/g)].map((m) => decodeEntities(m[1])).join('')
  }
  const begin = fields.find((f) => f[1] === 'begin' && /^\s*TOC\b/.test(instrOf(f)))
  if (!begin) return front
  let depth = 0
  const end = fields.find((f) => {
    if (f.index < begin.index || f[1] === 'separate') return false
    depth += f[1] === 'begin' ? 1 : -1
    return depth === 0
  })
  const separate = fields.find((f) => f.index > begin.index && f[1] === 'separate')
  if (!end || !separate) return front
  const instr = instrOf(begin)
  // the lines of the template show how a line of each level looks
  const levels = new Map(Object.entries(byName).filter(([name]) => /^paragraph:toc \d$/.test(name)).map(([name, st]) => [st.id, Number(name.at(-1))]))
  const own = {}
  for (const m of xml.slice(paragraphStart(xml, begin.index)).matchAll(/<w:p[\s>](?:(?!<w:p[\s>])[\s\S])*?<\/w:p>/g)) {
    const level = levels.get(styleOf(m[0]))
    if (level && !own[level] && /<w:tabs>/.test(m[0])) own[level] = paragraphProps(m[0])
  }
  const lines = tocLines(headings, instr || TOC_INSTR, look, byName, own)
  const pStart = paragraphStart(xml, begin.index)
  const rStart = runStart(xml, begin.index)
  const pEnd = xml.indexOf('</w:p>', end.index)
  if (!lines || pStart < 0 || rStart < pStart || pEnd < 0) return front
  const rEnd = xml.indexOf('</w:r>', end.index) + 6
  // text in front of the field or behind it, in the same paragraph, stays
  const lead = xml.slice(pStart, rStart)
  const tail = xml.slice(rEnd, pEnd)
  const endP = xml.slice(paragraphStart(xml, end.index), pEnd)
  const out = (/<w:t[\s>]/.test(lead) ? `${lead}</w:p>` : '') + lines + (/<w:t[\s>]/.test(tail) ? `<w:p>${child(`${endP}</w:p>`, 'w:pPr')}${tail}</w:p>` : '')
  return [...front.slice(0, toc.from), xml.slice(0, pStart) + out + xml.slice(pEnd + 6), ...front.slice(toc.to + 1)]
}

/** The headings in front of the body (a change history, for example) are in the table of contents too. */
function frontHeadings(front, toc, look, styles, count, marks) {
  const levels = new Map(Object.entries(styles).map(([level, s]) => [s.id, Number(level)]))
  const found = []
  const out = front.map((c, index) => {
    if (!isP(c) || (toc && index >= toc.from && index <= toc.to)) return c
    const level = levels.get(styleOf(c))
    const text = textOfXml(c)
    if (!level || !text) return c
    const auto = hasNumbering(paragraphProps(c), styles[level])
    const number = auto ? count(level) : ''
    const mark = marks()
    found.push({ level, text, number: auto ? number : '', mark })
    const at = c.indexOf('</w:pPr>') >= 0 ? c.indexOf('</w:pPr>') + 8 : c.indexOf('>') + 1
    return c.slice(0, at) + bookmarkStart(mark) + c.slice(at, c.lastIndexOf('</w:p>')) + bookmarkEnd(mark) + '</w:p>'
  })
  return { front: out, headings: found }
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

/** plain: without the look of a header cell (bold, a repeated header row) */
const cellWith = (tc, text, plain = false) => {
  const p = childrenOf(inner(tc)).find(isP) ?? '<w:p></w:p>'
  const full = /\/>$/.test(p) ? '<w:p></w:p>' : p
  const pPr = child(full, 'w:pPr')
  const rPr = plain ? '' : (/<w:rPr>[\s\S]*?<\/w:rPr>/.exec(full.replace(pPr, ''))?.[0] ?? '')
  return `<w:tc>${child(tc, 'w:tcPr')}<w:p>${pPr}${textRun(String(text ?? ''), rPr)}</w:p></w:tc>`
}
const rowWith = (tr, cells, plain = false) => `<w:tr>${plain ? child(tr, 'w:trPr').replace(/<w:tblHeader(\s[^>]*)?\/>/, '') : child(tr, 'w:trPr')}${cells.join('')}</w:tr>`

/** Fills a table of the template, in its own look. rows: [label, value] pairs, or the cells under the header row. */
function fillTable(xml, rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((r) => Array.isArray(r) && r.some((c) => String(c ?? '').trim()))
  const old = tableRows(xml)
  if (!list.length || !old.length) return xml
  const first = xml.indexOf(old[0])
  const last = xml.lastIndexOf(old.at(-1)) + old.at(-1).length
  let next
  if (tableKind(old) === 'labels') {
    // "To be confirmed" in the cover table of the client is noise: the cell stays empty for a person to fill in
    const values = new Map(list.filter((r) => !UNKNOWN.test(String(r[1] ?? '').trim())).map((r) => [keyOf(r[0]), r[1]]))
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
  const headings = headingsOf(t.children, t.styles)
  const start = bodyStart(t.children, headings)
  const look = lookOf(t, start, headings)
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

  // the headings get bookmarks, so that the table of contents can link to them
  let markNo = Math.max(0, ...[...strFromU8(t.files['word/document.xml']).matchAll(/<w:bookmarkStart\s[^>]*w:id="(\d+)"/g)].map((m) => Number(m[1]))) + 1
  const marks = () => {
    const id = markNo++
    return { id, name: `_TocQD${id}` }
  }
  const count = counter()
  const blocks = bodyBlocks(html, hasCover)
  addStyles(t, { heading: [...new Set(blocks.filter((b) => b.type === 'heading' && !look.heading[b.level]).map((b) => b.level))], toc: [] })
  const toc = tocOf(t.children)
  const tocInFront = toc && toc.to < front.length ? toc : null
  const before = frontHeadings(front, tocInFront, look, t.styles, count, marks)
  const body = bodyXml(blocks, { look, styles: t.styles, count, marks, sections: bodySections(t.children, headings, start) })
  if (tocInFront) {
    const all = [...before.headings, ...body.headings]
    addStyles(t, { heading: [], toc: [...new Set(all.map((h) => h.level))] })
    front = writeToc(before.front, tocInFront, all, look, t.styleInfo.byName)
    askToUpdateFields(t.files)
  } else front = before.front

  const pageBreak = start.pageBreak ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : ''
  const rest = t.children.slice(start.keepFrom)
  const document = fillPlaceholders(t.before + front.join(''), texts) + pageBreak + fillPlaceholders(body.xml, texts) + fillPlaceholders(rest.join(''), texts) + t.sectPr + t.after
  for (const name of partsWithText(t.files)) if (name !== 'word/document.xml') t.files[name] = strToU8(fillPlaceholders(strFromU8(t.files[name]), texts))
  t.files['word/document.xml'] = strToU8(document)
  return Buffer.from(zipSync(t.files))
}
