// QuickDev Agent: document grounding. The QuickDev guide (docs/knowledge/*.md, one piece per "## " section) and the
// help topics of QuickDev's own apps (app/*/tourd/help.json) are searched with BM25, so the agent answers "how do
// I ..." from what is written, not from what the model imagines. No vector store, no external service: the corpus is
// small and changes with the code. Read once and again when a file changed (a developer edits the guide).
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const STOP = new Set(
  'a an and are as at be by can do does for from has have how i if in into is it its me my of on or our so that the their them then there these this to us was we what when where which who why will with you your'.split(
    ' ',
  ),
)

/** Words of a text, lower case, without stop words, roughly stemmed (reviews → review, pulling → pull). */
export function words(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9äöüß#./-]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[./-]+|[./-]+$/g, ''))
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem)
}

/** A rough English stem, the same for the forms of a word: reviews, review → review; pulling → pull; guides → guid. */
function stem(w) {
  if (w.length <= 3 || /\d/.test(w)) return w
  if (w.endsWith('ies') && w.length > 4) w = w.slice(0, -3) + 'y'
  else if (/(ch|sh|ss|x)es$/.test(w)) w = w.slice(0, -2)
  else if (w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1)
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3)
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2)
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1)
  return w
}

/** The sections of a guide file: [{ title, heading, page, text }]. */
export function sectionsOf(md, file = '') {
  const out = []
  const body = String(md).replace(/<!--[\s\S]*?-->/g, '')
  const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? file
  for (const part of body.split(/^##\s+/m).slice(1)) {
    const [head, ...rest] = part.split('\n')
    let page = null
    const lines = rest.filter((l) => {
      const m = l.match(/^Page:\s*([\w.]+)\s*$/)
      if (m) page = m[1]
      return !m
    })
    const text = lines.join('\n').trim()
    if (text) out.push({ title, heading: head.trim(), page, text, source: `Guide: ${title} › ${head.trim()}` })
  }
  return out
}

const HELP_APPS = [
  ['quickdev', 'Home, dashboard and header'],
  ['designer-ui5', 'Design, Go-live and Files'],
  ['quicktest', 'Testing'],
  ['quickreview', 'Review, Guidelines and Settings'],
]

let cache = null

function signature(root) {
  const dir = join(root, 'docs', 'knowledge')
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.md')) : []
  const stamps = files.map((f) => `${f}:${statSync(join(dir, f)).mtimeMs}`)
  for (const [app] of HELP_APPS) {
    const p = join(root, 'app', app, 'tourd', 'help.json')
    if (existsSync(p)) stamps.push(`${app}:${statSync(p).mtimeMs}`)
  }
  return { dir, files, key: stamps.join('|') }
}

/** Every piece that can be found: the guide's sections, then the help topics. */
export function loadKnowledge(root = process.cwd()) {
  const sig = signature(root)
  if (cache && cache.root === root && cache.key === sig.key) return cache.index
  const docs = []
  for (const f of sig.files.sort()) docs.push(...sectionsOf(readFileSync(join(sig.dir, f), 'utf8'), f).map((s) => ({ ...s, kind: 'guide' })))
  for (const [app, area] of HELP_APPS) {
    const p = join(root, 'app', app, 'tourd', 'help.json')
    if (!existsSync(p)) continue
    try {
      for (const t of JSON.parse(readFileSync(p, 'utf8')).topics ?? []) {
        const text = [t.summary, t.text, t.note].filter(Boolean).join(' ').trim()
        if (text) docs.push({ kind: 'help', title: area, heading: t.title, page: null, text, source: `Help (${area}): ${t.title}` })
      }
    } catch {
      /* a broken help file is not the agent's problem */
    }
  }
  cache = { root, key: sig.key, index: buildIndex(docs) }
  return cache.index
}

/** BM25 over the pieces; the heading and title count three times. */
export function buildIndex(docs) {
  const terms = docs.map((d) => {
    const head = words(`${d.heading} ${d.title}`)
    return [...head, ...head, ...head, ...words(d.text)]
  })
  const df = new Map()
  for (const t of terms) for (const w of new Set(t)) df.set(w, (df.get(w) ?? 0) + 1)
  const avg = terms.reduce((n, t) => n + t.length, 0) / Math.max(1, terms.length)
  const N = docs.length
  return {
    docs,
    search(query, k = 4) {
      const q = [...new Set(words(query))]
      if (!q.length) return []
      const scored = docs.map((d, i) => {
        const tf = new Map()
        for (const w of terms[i]) tf.set(w, (tf.get(w) ?? 0) + 1)
        let score = 0
        for (const w of q) {
          const f = tf.get(w)
          if (!f) continue
          const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5))
          score += (idf * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (terms[i].length / avg)))
        }
        // the guide explains and links to the page, a help topic describes one control: the guide wins a near tie
        return { d, score: score * (d.kind === 'guide' ? 1.25 : 1) }
      })
      return scored
        .filter((s) => s.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, k)
        .map((s) => ({ ...s.d, score: Math.round(s.score * 100) / 100 }))
    },
  }
}

const PAGE_LABEL = {
  home: 'Home',
  overview: 'dashboard',
  files: 'Files',
  'spec.documents': 'Specification',
  'spec.new': 'New specification',
  'spec.library': 'Guidelines and templates',
  settings: 'Settings',
  'settings.guidelines': 'Guidelines',
  'design.recordings': 'Recordings',
  'design.tours': 'Tours',
  'design.help': 'Help',
  'testing.dashboard': 'Testing',
  'testing.requirements': 'Requirements',
  'testing.cases': 'Test cases',
  'testing.coverage': 'Coverage',
  'testing.runs': 'Test runs',
  'testing.automation': 'Automation',
  'testing.scripts': 'wdi5 scripts',
  'testing.setup': 'Testing setup',
  'review.reviews': 'Reviews',
  'golive.readiness': 'Readiness',
  'golive.checklist': 'Checklist',
  'golive.cutover': 'Cutover plans',
  'golive.runbook': 'Runbook',
}

/** What search_docs gives the model and the chat. */
export function searchDocs(query, { root, k = 4 } = {}) {
  return loadKnowledge(root)
    .search(query, k)
    .map((d) => ({ title: d.heading, text: d.text.length > 1500 ? d.text.slice(0, 1500) + '…' : d.text, source: d.source, page: d.page, pageLabel: d.page ? (PAGE_LABEL[d.page] ?? d.page) : null, score: d.score }))
}
