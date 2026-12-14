// A specification as a list of sections. Regenerating changes single sections: the AI returns only what is different and
// applyChanges() puts it into the document, so every other section stays exactly as it was.
import { blocksOf, cleanHtml, decodeEntities, escapeHtml, textOf, walk } from './html.js'

const CONTAINER = new Set(['table', 'ul', 'ol', 'dl', 'blockquote', 'pre'])

/** Same heading? Numbers, case, punctuation and "&" / "and" do not matter. */
export const norm = (title) =>
  decodeEntities(title)
    .toLowerCase()
    .replace(/^\s*\d+(\.\d+)*\.?\s+/, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

export const sameTitle = (a, b) => norm(a) === norm(b)

/**
 * One entry for every heading (h1 to h4) with the text up to the next heading; text in front of the first heading has level 0.
 * @returns {{id: string, level: number, title: string, html: string}[]}
 */
export function splitSections(html) {
  // wrappers around several sections would be cut in two; an empty paragraph separates texts in the same way
  const s = String(html ?? '').replace(/(?:<\/?(?:div|section)>\s*)+/g, '<p></p>').replace(/^(?:<p><\/p>)+|(?:<p><\/p>)+$/g, '')
  const starts = []
  let depth = 0
  walk(s, {
    text: () => {},
    tag: ({ close, name, raw, end }) => {
      if (CONTAINER.has(name)) depth = Math.max(0, depth + (close ? -1 : 1))
      else if (!close && !depth && /^h[1-4]$/.test(name)) starts.push({ at: end - raw.length, level: Number(name[1]) })
      return 0
    },
  })
  const pieces = starts.map((h, i) => {
    const part = s.slice(h.at, starts[i + 1]?.at)
    return { level: h.level, title: blocksOf(part.slice(0, part.indexOf('</h') + 5))[0]?.text ?? '', html: part }
  })
  const intro = s.slice(0, starts[0]?.at)
  if (textOf(intro)) pieces.unshift({ level: 0, title: '', html: intro })
  return pieces.map((p, i) => ({ id: `S${i + 1}`, ...p }))
}

export const joinSections = (pieces) => pieces.map((p) => p.html).join('')

const withLevel = (piece, level) => {
  const l = Math.min(4, Math.max(1, level))
  return { ...piece, level: l, html: piece.html.replace(/^<h[1-4]>/, `<h${l}>`).replace(/<\/h[1-4]>/, `</h${l}>`) }
}
/** The index behind a section and everything below it. */
const endOf = (pieces, index, level = pieces[index].level) => {
  let i = index + 1
  if (!level) return i // text in front of the first heading has nothing below it
  while (i < pieces.length && pieces[i].level > level) i++
  return i
}
/** The title of the document: the only h1, at the top. */
const hasTitle = (pieces) => pieces[0]?.level === 1 && pieces.length > 1 && pieces.slice(1).every((p) => p.level > 1)

/** One h1: a second one would be read as another document. Only when the first h1 is the title, not a section of the template. */
export function oneTitle(html, sections = []) {
  const pieces = splitSections(html)
  if (pieces[0]?.level !== 1 || sections.some((s) => norm(s.title) === norm(pieces[0].title))) return joinSections(pieces)
  return joinSections(pieces.map((p, i) => (i && p.level === 1 ? withLevel(p, 2) : p)))
}

/**
 * @param {string} html the current document
 * @param {{action: string, section?: string, after?: string, html?: string}[]} changes as the AI returned them
 * @returns {{html: string, changed: string[], added: string[], removed: string[]}}
 */
export function applyChanges(html, changes) {
  const pieces = splitSections(html)
  const byId = new Map(pieces.map((p) => [p.id, p]))
  const titled = hasTitle(pieces)
  const first = pieces[0]
  const report = { changed: [], added: [], removed: [] }
  const name = (p) => p.title || 'Introduction'
  const lastAdded = new Map()

  const overwrite = (old, next) => {
    const before = textOf(old.html)
    Object.assign(old, { html: next.html, title: next.title || old.title })
    if (textOf(old.html) !== before) report.changed.push(name(old))
  }

  for (const c of Array.isArray(changes) ? changes : []) {
    const fresh = splitSections(cleanHtml(c?.html))
    const target = byId.get(String(c?.section ?? '').replace(/[[\]]/g, ''))
    if (c?.action === 'delete') {
      const at = pieces.indexOf(target)
      if (at < 0 || (titled && target === first)) continue
      report.removed.push(...pieces.splice(at, endOf(pieces, at) - at).map(name))
    } else if (c?.action === 'replace') {
      if (!pieces.includes(target) || !fresh.length) continue
      const [head, ...rest] = fresh
      // an answer without its heading keeps the old one; the level never changes
      const heading = target.level ? target.html.slice(0, target.html.indexOf('</h') + 5) : ''
      overwrite(target, head.level && target.level ? withLevel(head, target.level) : { title: '', html: head.level ? head.html : heading + head.html })
      const shift = head.level ? target.level - head.level : 0
      let last = target
      for (const r of rest) {
        const at = pieces.indexOf(target)
        const below = pieces.slice(at + 1, endOf(pieces, at))
        const known = below.find((p) => norm(p.title) === norm(r.title))
        if (known) {
          overwrite(known, withLevel(r, known.level))
          last = known
        } else if (!pieces.some((p) => norm(p.title) === norm(r.title))) {
          // a new subsection; a copy of a section somewhere else was not asked for
          const piece = withLevel(r, r.level + shift)
          const i = last === target ? endOf(pieces, at) : endOf(pieces, pieces.indexOf(last), piece.level)
          pieces.splice(i, 0, piece)
          report.added.push(name(piece))
          last = piece
        }
      }
    } else if (c?.action === 'add') {
      if (!fresh.some((p) => p.level)) continue
      const top = Math.min(...fresh.filter((p) => p.level).map((p) => p.level))
      const shift = titled && top === 1 ? 1 : 0
      const list = fresh.map((p) => (p.level ? withLevel(p, p.level + shift) : p))
      const anchor = byId.get(String(c.after ?? '').replace(/[[\]]/g, ''))
      // several new sections behind the same one keep their order
      const behind = lastAdded.get(anchor) ?? anchor
      const at = pieces.indexOf(behind)
      pieces.splice(at < 0 ? pieces.length : endOf(pieces, at, top + shift), 0, ...list)
      lastAdded.set(anchor, list.at(-1))
      report.added.push(...list.filter((p) => p.level).map(name))
    }
  }
  // changed or added first and removed after that: only removed
  for (const k of ['changed', 'added']) report[k] = report[k].filter((t) => !report.removed.includes(t) || pieces.some((p) => name(p) === t))
  return { html: joinSections(pieces), ...Object.fromEntries(Object.entries(report).map(([k, v]) => [k, [...new Set(v)]])) }
}

/** Which section of the document belongs to which section of the template (in order; every one is used once). */
function matchTemplate(pieces, sections) {
  const free = new Set(pieces)
  const take = (test) => {
    for (const p of free)
      if (p.title && test(norm(p.title))) {
        free.delete(p)
        return p
      }
    return null
  }
  const found = sections.map((s) => take((t) => t === norm(s.title)))
  // slightly reworded ("Security" for "Security Concept" is not enough, "Error Handling Concept" for "Error Handling" is)
  const close = (a, b) => (a.includes(b) || b.includes(a)) && Math.min(a.length, b.length) / Math.max(a.length, b.length) >= 0.6
  // the title of the document ("Web Orders") is not the section "Orders"
  if (hasTitle(pieces)) free.delete(pieces[0])
  return found.map((p, i) => p ?? take((t) => close(t, norm(sections[i].title))))
}

export const missingSections = (html, sections = []) => {
  const found = matchTemplate(splitSections(html), sections)
  return sections.filter((_, i) => !found[i])
}

/** Adds the missing sections of the template at their place. written: HTML by title or by section; without it "To be confirmed". onlyTitle: html is just the h1. */
export function addMissing(html, sections = [], written = new Map(), { onlyTitle = false } = {}) {
  const pieces = splitSections(html)
  const found = onlyTitle ? [] : matchTemplate(pieces, sections)
  const texts = new Map([...written].filter(([key]) => typeof key === 'string').map(([title, text]) => [norm(title), text]))
  const shift = hasTitle(pieces) || pieces.length === 1 ? 1 : 0
  const open = []
  sections.forEach((s, i) => {
    if (found[i]) return
    const level = Math.min(4, s.level + shift)
    let body = splitSections(cleanHtml(written.get(s) ?? texts.get(norm(s.title))))
    // the heading comes from the template; what the AI wrote under it stays below it
    if (body[0]?.level) body = [{ ...body[0], html: body[0].html.slice(body[0].html.indexOf('</h') + 5) }, ...body.slice(1)]
    if (!textOf(joinSections(body))) {
      open.push(s.title)
      body = [{ html: '<p>To be confirmed.</p>' }]
    }
    const own = { level, title: s.title, html: `<h${level}>${escapeHtml(s.title)}</h${level}>${body[0].html}` }
    const below = body.slice(1).map((p) => withLevel(p, Math.max(level + 1, p.level)))
    const before = found.slice(0, i).findLast(Boolean)
    const next = found.slice(i + 1).find(Boolean)
    const at = before ? endOf(pieces, pieces.indexOf(before), level) : next ? pieces.indexOf(next) : pieces.length
    pieces.splice(at, 0, own, ...below)
    found[i] = own
  })
  return { html: joinSections(pieces), open }
}

/**
 * The document in the shape of the Word template. A heading of a template section gets the level of that section (the AI
 * sometimes writes a subsection as a chapter), and the chapters come in the order of the template. A section the template
 * does not have stays behind the chapter it follows; the title (h1) and text in front stay at the top.
 */
export function alignToTemplate(html, sections = []) {
  if (!sections.length) return html
  const pieces = splitSections(html)
  const used = new Set()
  let pos = -1
  const placed = pieces.map((p) => {
    if (p.level < 2) return { p, at: -1 }
    const n = norm(p.title)
    let k = sections.findIndex((s, i) => i > pos && !used.has(i) && norm(s.title) === n)
    if (k < 0) k = sections.findIndex((s, i) => !used.has(i) && norm(s.title) === n)
    if (k < 0) return { p, at: null }
    used.add(k)
    pos = k
    return { p: sections[k].level + 1 === p.level ? p : withLevel(p, sections[k].level + 1), at: k }
  })
  // the title and text in front stay first; a chapter is an h2 with everything below it
  const front = []
  const chapters = []
  for (const x of placed) {
    if (x.at === -1 && !chapters.length) front.push(x)
    else if (x.p.level <= 2 || !chapters.length) chapters.push({ head: x, list: [x] })
    else chapters.at(-1).list.push(x)
  }
  // a chapter the template does not have stays behind the one before it
  let last = -1
  const keyed = chapters.map((c, i) => {
    if (c.head.at != null && c.head.at >= 0) last = c.head.at
    return { key: c.head.at != null && c.head.at >= 0 ? c.head.at : last + 0.5, i, c }
  })
  keyed.sort((a, b) => a.key - b.key || a.i - b.i)
  return joinSections([...front.map((x) => x.p), ...keyed.flatMap((x) => x.c.list.map((y) => y.p))])
}
