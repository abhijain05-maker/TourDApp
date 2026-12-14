// The HTML of a technical specification. What the AI returns is rebuilt from an allow-list (structure only: no attributes
// but colspan/rowspan, no scripts, styles, links or images), so it can be shown and downloaded safely. blocksOf() turns
// it into headings, paragraphs, lists, code and tables for the Word document.

const BLOCK = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'ul', 'ol', 'li', 'pre', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'div', 'section', 'blockquote', 'hr', 'br', 'dl', 'dt', 'dd'])
const INLINE = new Set(['strong', 'b', 'em', 'i', 'u', 'code', 'span', 'sub', 'sup'])
const VOID = new Set(['br', 'hr'])
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'noscript', 'template', 'title', 'svg', 'math', 'textarea'])
const IN_CODE = new Set(['pre', 'code', 'br', 'strong', 'b', 'em', 'i', 'span'])

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', bull: '•', rarr: '→', larr: '←', le: '≤', ge: '≥', ne: '≠', middot: '·', copy: '©', reg: '®', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', times: '×' }

export const decodeEntities = (s) =>
  String(s ?? '').replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all
    const code = dec ? Number(dec) : parseInt(hex, 16)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
  })

export const escapeHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const TAG = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g

/** Walks over tags and texts (texts still carry their entities). */
export function walk(html, { text, tag }) {
  const s = String(html ?? '')
  let last = 0
  TAG.lastIndex = 0
  for (let m; (m = TAG.exec(s)); ) {
    if (m.index > last) text(s.slice(last, m.index))
    last = TAG.lastIndex
    if (!m[2]) continue // a comment
    const skipTo = tag({ close: !!m[1], name: m[2].toLowerCase(), attrs: m[3], raw: m[0], end: last, source: s })
    if (skipTo > last) TAG.lastIndex = last = skipTo
  }
  if (last < s.length) text(s.slice(last))
}

/** The HTML with the allowed tags only. Inside a code block everything else is kept as text: an XML sample stays readable. */
export function cleanHtml(html) {
  let out = ''
  let code = 0
  const open = []
  const closeUntil = (name) => {
    const at = open.lastIndexOf(name)
    if (at < 0) return
    while (open.length > at) {
      const n = open.pop()
      if (n === 'pre' || n === 'code') code--
      out += `</${n}>`
    }
  }
  walk(html, {
    text: (t) => {
      out += t.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/&(?!(?:#\d+|#x[\da-f]+|[a-z]+);)/gi, '&amp;')
    },
    tag: ({ close, name, attrs, raw, end, source }) => {
      // an inline <code> that was never closed ends with its paragraph
      const ends = close && BLOCK.has(name) && open.includes(name) && !open.includes('pre')
      if (code && !IN_CODE.has(name) && !ends) {
        out += escapeHtml(raw)
        return 0
      }
      if (DROP_WITH_CONTENT.has(name)) {
        if (close) return 0
        const stop = source.slice(end).search(new RegExp(`</${name}\\s*>`, 'i'))
        return stop < 0 ? source.length : end + stop
      }
      if (!BLOCK.has(name) && !INLINE.has(name)) return 0
      if (VOID.has(name)) {
        if (!close) out += `<${name}>`
        return 0
      }
      if (close) {
        closeUntil(name)
        return 0
      }
      const spans = name === 'td' || name === 'th' ? [...attrs.matchAll(/\b(colspan|rowspan)\s*=\s*["']?(\d{1,2})/gi)].map((a) => ` ${a[1].toLowerCase()}="${a[2]}"`).join('') : ''
      open.push(name)
      if (name === 'pre' || name === 'code') code++
      out += `<${name}${spans}>`
      return 0
    },
  })
  while (open.length) out += `</${open.pop()}>`
  return withoutEchoedTitles(out.trim())
}

const plainTitle = (html) =>
  decodeEntities(html.replace(/<[^>]*>/g, ''))
    .toLowerCase()
    .replace(/^\s*\d+(\.\d+)*\.?\s+/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

/** The AI sometimes writes the heading again as a "caption" of the table under it: once is enough. */
const withoutEchoedTitles = (html) =>
  html.replace(/(<h([1-6])(?:\s[^>]*)?>([\s\S]*?)<\/h\2>)\s*<p>([\s\S]*?)<\/p>(?=\s*<table[\s>])/g, (all, heading, level, title, p) =>
    plainTitle(title) && plainTitle(title) === plainTitle(p) ? heading : all,
  )

const joined = (runs) => runs.map((r) => r.text).join('')

/** Collapses white space over the runs of one paragraph and drops empty ones. */
function tidy(runs) {
  const out = []
  let space = true // at the start
  for (const r of runs) {
    let text = ''
    for (const part of r.text.split(/(\n|[^\S\n]+)/)) {
      if (!part) continue
      if (part === '\n') {
        text = text.replace(/ $/, '') + '\n'
        space = true
      } else if (/^\s+$/.test(part)) {
        if (!space) text += ' '
        space = true
      } else {
        text += part
        space = false
      }
    }
    if (text) out.push({ ...r, text })
  }
  while (out.length && !out.at(-1).text.trim()) out.pop()
  if (out.length) out.at(-1).text = out.at(-1).text.trimEnd()
  return out
}

/**
 * @returns {{type: 'heading'|'paragraph'|'bullet'|'numbered'|'code'|'table', level?: number, number?: number, text?: string,
 *   runs?: {text: string, bold?: boolean, italic?: boolean, code?: boolean}[], rows?: {text: string, header: boolean, span: number}[][]}[]}
 */
export function blocksOf(html) {
  const blocks = []
  const lists = [] // open lists: { ordered, n }
  let runs = []
  let style = { bold: 0, italic: 0, code: 0 }
  let pre = null
  let heading = 0
  let item = null // the open list item, until its text was written
  let table = null // { rows, cell, depth }

  const flush = () => {
    const r = tidy(runs)
    runs = []
    if (!r.length) return
    const text = joined(r)
    if (heading) blocks.push({ type: 'heading', level: heading, text, runs: r })
    else if (item) {
      blocks.push({ type: item.ordered ? 'numbered' : 'bullet', level: lists.length || 1, number: item.n, text, runs: r })
      item = null
    } else blocks.push({ type: 'paragraph', text, runs: r })
  }
  const endCell = () => {
    if (!table?.cell) return
    table.cell.text = table.cell.text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n').trim()
    table.cell = null
  }

  walk(html, {
    text: (t) => {
      const text = decodeEntities(t)
      if (pre !== null) pre += text
      else if (table) {
        if (table.cell) table.cell.text += text.replace(/\s+/g, ' ')
      } else runs.push({ text: text.replace(/\s+/g, ' '), ...(style.bold > 0 && { bold: true }), ...(style.italic > 0 && { italic: true }), ...(style.code > 0 && { code: true }) })
    },
    tag: ({ close, name, attrs }) => {
      if (table && name !== 'table') {
        if (name === 'tr') {
          endCell()
          if (!close) table.rows.push([])
        } else if (name === 'td' || name === 'th') {
          endCell()
          if (!close) {
            if (!table.rows.length) table.rows.push([])
            table.cell = { text: '', header: name === 'th', span: Math.max(1, Number(/colspan="(\d+)"/.exec(attrs)?.[1] ?? 1)) }
            table.rows.at(-1).push(table.cell)
          }
        } else if (table.cell && (name === 'br' || (close && ['p', 'li', 'div', 'pre'].includes(name)))) table.cell.text += '\n'
        else if (table.cell && name === 'li' && !close) table.cell.text += '• '
        return 0
      }
      if (name === 'table') {
        if (!close) {
          if (table) table.depth++
          else {
            flush()
            table = { rows: [], cell: null, depth: 1 }
          }
        } else if (table && --table.depth === 0) {
          endCell()
          const rows = table.rows.filter((r) => r.some((c) => c.text))
          if (rows.length) blocks.push({ type: 'table', rows })
          table = null
        }
        return 0
      }
      const d = close ? -1 : 1
      if (name === 'pre') {
        if (!close) {
          flush()
          pre = ''
        } else if (pre !== null) {
          const text = pre.replace(/\r/g, '').replace(/^\n+|\s+$/g, '')
          if (text) blocks.push({ type: 'code', text })
          pre = null
        }
      } else if (name === 'br') {
        if (pre !== null) pre += '\n'
        else runs.push({ text: '\n' })
      } else if (pre !== null) return 0
      else if (name === 'strong' || name === 'b' || name === 'dt') {
        if (name === 'dt') flush()
        style.bold += d
      } else if (name === 'em' || name === 'i') style.italic += d
      else if (name === 'code') style.code += d
      else if (/^h[1-6]$/.test(name)) {
        flush()
        heading = close ? 0 : Number(name[1])
      } else if (name === 'ul' || name === 'ol') {
        flush()
        if (close) lists.pop()
        else lists.push({ ordered: name === 'ol', n: 0 })
        item = null
      } else if (name === 'li') {
        flush()
        const list = lists.at(-1)
        item = close ? null : { ordered: !!list?.ordered, n: list ? ++list.n : 1 }
      } else if (BLOCK.has(name)) flush()
      return 0
    },
  })
  flush()
  return blocks
}

/** Plain text of an HTML document, with headings, lists and table rows still recognisable (for the AI and for search). */
export const textOf = (html) =>
  blocksOf(html)
    .map((b) => {
      if (b.type === 'heading') return `\n${'#'.repeat(b.level)} ${b.text}`
      if (b.type === 'bullet') return `${'  '.repeat(b.level - 1)}- ${b.text}`
      if (b.type === 'numbered') return `${'  '.repeat(b.level - 1)}${b.number}. ${b.text}`
      if (b.type === 'table') return b.rows.map((r) => `| ${r.map((c) => c.text.replace(/\n/g, ' ; ')).join(' | ')} |`).join('\n')
      return b.text
    })
    .join('\n')
    .trim()

const CSS = `body{margin:0;background:#fff}
.doc{font-family:Arial,sans-serif;line-height:1.6;color:#222;max-width:1200px;margin:0 auto;padding:20px;overflow-wrap:break-word}
h1{color:#203864;font-size:28px;margin:0 0 18px;padding-bottom:10px;border-bottom:3px solid #203864}
h2{color:#1f4e79;font-size:22px;margin:30px 0 14px;padding-left:12px;border-left:4px solid #1f4e79}
h3{color:#244061;font-size:18px;margin:22px 0 10px}
p{margin:0 0 12px}ul,ol{margin:0 0 12px 24px;padding-left:18px}li{margin:5px 0}
table{width:100%;border-collapse:collapse;margin:16px 0 22px}
th,td{border:1px solid #d9d9d9;padding:9px 11px;text-align:left;vertical-align:top}
th{background:#f3f6fa;color:#203864}tr:nth-child(even) td{background:#fbfbfb}
pre{background:#f7f7f7;border:1px solid #e0e0e0;border-radius:4px;padding:12px;white-space:pre-wrap;margin:12px 0 18px}
code{font-family:"Courier New",monospace;font-size:13px}
.toc{margin:0 0 28px;padding:14px 18px;background:#f7f9fc;border:1px solid #e1e7f0;border-radius:4px}
.toc p{margin:0 0 8px;font-weight:bold;color:#203864}.toc a{display:block;color:#1f4e79;text-decoration:none;padding:2px 0}
.toc a:hover{text-decoration:underline}.toc .l2{padding-left:20px}.toc .l3{padding-left:40px;font-size:14px}`

/** The table of contents under the title, as in the Word template: three levels of headings, each a link. */
export function withContents(html) {
  const list = []
  const body = String(html ?? '').replace(/<h([2-4])>([\s\S]*?)<\/h\1>/g, (all, level, inner) => {
    const id = `sec${list.length + 1}`
    list.push({ level: Number(level), id, text: inner.replace(/<[^>]*>/g, '') })
    return `<h${level} id="${id}">${inner}</h${level}>`
  })
  if (list.length < 3) return body
  const top = Math.min(...list.map((h) => h.level))
  const nav = `<nav class="toc"><p>Contents</p>${list.map((h) => `<a class="l${h.level - top + 1}" href="#${h.id}">${h.text}</a>`).join('')}</nav>`
  const title = /^\s*<h1>[\s\S]*?<\/h1>/.exec(body)
  return title ? title[0] + nav + body.slice(title[0].length) : nav + body
}

/** A complete page. Its own policy forbids scripts and any request, so it is safe in the preview frame and as a file. */
export const htmlPage = (html, title) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escapeHtml(title)}</title><style>${CSS}</style></head>
<body><div class="doc">${withContents(cleanHtml(html))}</div></body></html>`
