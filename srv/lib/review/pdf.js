// A small PDF writer: A4 pages, the standard fonts (Helvetica, Helvetica-Bold, Helvetica-Oblique, Courier), text,
// filled rectangles and lines, compressed page contents. Enough for a clean report, without a dependency.
// Text is WinAnsi (Latin-1 and the usual typographic characters); other characters print as "?".
import { zlibSync } from 'fflate'

export const A4 = { width: 595.28, height: 841.89 }

// widths of the printable ASCII characters (32..126) in 1/1000 em, from the Adobe font metrics
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584]
const HELV_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584]

export const FONTS = { regular: 'F1', bold: 'F2', italic: 'F3', mono: 'F4' }
const BASE = { F1: 'Helvetica', F2: 'Helvetica-Bold', F3: 'Helvetica-Oblique', F4: 'Courier' }

// Unicode -> WinAnsi byte for the characters outside Latin-1
const WIN = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f }
const SIMPLE = { 0x2192: '->', 0x2190: '<-', 0x2264: '<=', 0x2265: '>=', 0x2260: '!=', 0x2713: 'v', 0x2717: 'x', 0x00a0: ' ', 0x2009: ' ', 0x200b: '' }

/** The text as WinAnsi bytes (a latin1 string). */
export function winAnsi(text) {
  let out = ''
  for (const ch of String(text ?? '')) {
    const c = ch.codePointAt(0)
    if (c === 9) out += '    '
    else if (c < 32) continue
    else if (c <= 255) out += ch // ASCII, Latin-1, and 0x80-0x9F: already WinAnsi (text that went through here before)
    else if (WIN[c]) out += String.fromCharCode(WIN[c])
    else if (SIMPLE[c] !== undefined) out += SIMPLE[c]
    else out += '?'
  }
  return out
}

/** Width of a (WinAnsi) string in points. */
export function textWidth(text, font = 'F1', size = 10) {
  if (font === 'F4') return text.length * 0.6 * size
  const table = font === 'F2' ? HELV_BOLD : HELV
  let w = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    w += c >= 32 && c <= 126 ? table[c - 32] : 556
  }
  return (w * size) / 1000
}

/** Breaks text into lines that fit `width` (words first; a word longer than the line is cut). Keeps line breaks. */
export function wrap(text, font, size, width) {
  const out = []
  for (const para of winAnsi(text).split('\n')) {
    if (!para.length) {
      out.push('')
      continue
    }
    const words = font === 'F4' ? para.split(/(?<=\s)/) : para.split(/(?<= )/)
    let line = ''
    for (let word of words) {
      if (textWidth(line + word, font, size) <= width) {
        line += word
        continue
      }
      if (line.trim()) out.push(line.replace(/\s+$/, ''))
      line = ''
      while (textWidth(word, font, size) > width) {
        let n = Math.max(1, Math.floor((width / textWidth(word, font, size)) * word.length))
        while (n > 1 && textWidth(word.slice(0, n), font, size) > width) n--
        out.push(word.slice(0, n))
        word = word.slice(n)
      }
      line = font === 'F4' ? word : word.replace(/^ +/, '')
    }
    out.push(line.replace(/\s+$/, ''))
  }
  return out
}

const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
const num = (n) => (Math.round(n * 100) / 100).toString()
const rgb = (c) => {
  const h = String(c).replace('#', '')
  return [0, 2, 4].map((i) => num(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ')
}

export class PdfDoc {
  constructor({ title = 'Report', author = 'QuickReview' } = {}) {
    this.title = title
    this.author = author
    this.pages = []
  }

  addPage() {
    this.cur = []
    this.pages.push(this.cur)
    return this.pages.length
  }

  /** Coordinates from the TOP left corner, as people think of a page. */
  text(str, x, y, { font = 'F1', size = 10, color = '#1d2733' } = {}) {
    const s = winAnsi(str)
    if (!s) return
    this.cur.push(`BT /${font} ${num(size)} Tf ${rgb(color)} rg ${num(x)} ${num(A4.height - y - size * 0.8)} Td (${esc(s)}) Tj ET`)
  }

  rect(x, y, w, h, { fill, stroke, lineWidth = 0.6, radius = 0 } = {}) {
    const ops = []
    if (fill) ops.push(`${rgb(fill)} rg`)
    if (stroke) ops.push(`${rgb(stroke)} RG ${num(lineWidth)} w`)
    const by = A4.height - y - h
    if (radius > 0) {
      const r = Math.min(radius, w / 2, h / 2)
      const k = 0.5523 * r
      ops.push(
        `${num(x + r)} ${num(by)} m ${num(x + w - r)} ${num(by)} l ${num(x + w - r + k)} ${num(by)} ${num(x + w)} ${num(by + r - k)} ${num(x + w)} ${num(by + r)} c`,
        `${num(x + w)} ${num(by + h - r)} l ${num(x + w)} ${num(by + h - r + k)} ${num(x + w - r + k)} ${num(by + h)} ${num(x + w - r)} ${num(by + h)} c`,
        `${num(x + r)} ${num(by + h)} l ${num(x + r - k)} ${num(by + h)} ${num(x)} ${num(by + h - r + k)} ${num(x)} ${num(by + h - r)} c`,
        `${num(x)} ${num(by + r)} l ${num(x)} ${num(by + r - k)} ${num(x + r - k)} ${num(by)} ${num(x + r)} ${num(by)} c h`,
      )
    } else ops.push(`${num(x)} ${num(by)} ${num(w)} ${num(h)} re`)
    ops.push(fill && stroke ? 'B' : fill ? 'f' : 'S')
    this.cur.push(ops.join(' '))
  }

  line(x1, y1, x2, y2, { color = '#d5dadd', width = 0.6 } = {}) {
    this.cur.push(`${rgb(color)} RG ${num(width)} w ${num(x1)} ${num(A4.height - y1)} m ${num(x2)} ${num(A4.height - y2)} l S`)
  }

  /** @returns {Buffer} */
  toBuffer() {
    const objects = [] // [index] = body (latin1 string or Buffer)
    const add = (body) => objects.push(body) // object number = index + 1
    add('<< /Type /Catalog /Pages 2 0 R >>')
    add(null) // pages, filled in below
    const fontIds = {}
    for (const [key, base] of Object.entries(BASE)) {
      add(`<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`)
      fontIds[key] = objects.length
    }
    const fonts = Object.entries(fontIds).map(([k, id]) => `/${k} ${id} 0 R`).join(' ')
    const kids = []
    for (const ops of this.pages) {
      const data = zlibSync(Buffer.from(ops.join('\n'), 'latin1'))
      add(Buffer.concat([Buffer.from(`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), Buffer.from(data), Buffer.from('\nendstream', 'latin1')]))
      const contentId = objects.length
      add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(A4.width)} ${num(A4.height)}] /Resources << /Font << ${fonts} >> >> /Contents ${contentId} 0 R >>`)
      kids.push(objects.length)
    }
    objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
    const d = new Date()
    const stamp = `D:${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}00Z`
    add(`<< /Title (${esc(winAnsi(this.title))}) /Author (${esc(winAnsi(this.author))}) /Producer (QuickReview) /CreationDate (${stamp}) >>`)
    const infoId = objects.length

    const parts = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')]
    let offset = parts[0].length
    const offsets = []
    objects.forEach((body, i) => {
      offsets.push(offset)
      const head = Buffer.from(`${i + 1} 0 obj\n`, 'latin1')
      const content = Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1')
      const tail = Buffer.from('\nendobj\n', 'latin1')
      parts.push(head, content, tail)
      offset += head.length + content.length + tail.length
    })
    const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('')
    parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${offset}\n%%EOF\n`, 'latin1'))
    return Buffer.concat(parts)
  }
}
