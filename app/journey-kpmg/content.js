// The content the presentation shows: data.js, with the changes made in Settings on top.
// Settings keeps its changes in this browser (localStorage). Export / Import moves them to another browser; "Download
// data.js" writes a file that replaces data.js, so the change is there for everyone who opens the page.
import * as BASE from './data.js'

const KEY = 'qd-journey-kpmg-content'
export const APPS = BASE.APPS
export const RESULTS = ['sap', 'covered', 'partial', 'open']
export const LINKS = ['bridge', 'part', 'none', 'loop']
const copy = (v) => JSON.parse(JSON.stringify(v))
export const DEFAULTS = copy({ CHECKED: BASE.CHECKED, SOURCES: BASE.SOURCES, STATIONS: BASE.STATIONS, NEEDS: BASE.NEEDS })

const text = (v, fallback = '') => (typeof v === 'string' ? v : fallback)
const lines = (v) => (Array.isArray(v) ? v.map((t) => text(t).trim()).filter(Boolean) : [])

// Whatever comes in (saved, or an imported file) is made safe here: the stations stay the ones the map knows, a need
// points at one of them, a result is one of the four, and a source that does not exist is dropped.
export function clean(c) {
  if (!c || typeof c !== 'object') throw new Error('This is not a Journey settings file.')
  const SOURCES = {}
  for (const [k, v] of Object.entries(c.SOURCES && typeof c.SOURCES === 'object' ? c.SOURCES : {})) {
    if (Array.isArray(v) && text(v[0]).trim()) SOURCES[k] = [text(v[0]).trim(), text(v[1]).trim()]
  }
  const given = Array.isArray(c.STATIONS) ? c.STATIONS : []
  const STATIONS = DEFAULTS.STATIONS.map((d) => {
    const s = given.find((g) => g && g.key === d.key) || d
    const out = {
      key: d.key,
      name: text(s.name).trim() || d.name,
      title: text(s.title).trim() || d.title,
      link: LINKS.includes(s.link) ? s.link : d.link,
      sap: lines(s.sap),
      gap: lines(s.gap),
      us: lines(s.us),
    }
    if (text(s.gapTitle).trim()) out.gapTitle = text(s.gapTitle).trim()
    if (s.app && APPS[s.app]) out.app = s.app
    return out
  })
  const keys = STATIONS.map((s) => s.key)
  const NEEDS = (Array.isArray(c.NEEDS) ? c.NEEDS : []).filter((n) => n && text(n.need).trim()).map((n) => ({
    at: keys.includes(n.at) ? n.at : keys[0],
    need: text(n.need).trim(),
    sap: text(n.sap).trim(),
    left: text(n.left).trim(),
    us: text(n.us).trim(),
    status: RESULTS.includes(n.status) ? n.status : 'open',
    src: (Array.isArray(n.src) ? n.src : []).filter((k) => SOURCES[k]),
  }))
  return { CHECKED: text(c.CHECKED).trim() || DEFAULTS.CHECKED, SOURCES, STATIONS, NEEDS }
}

function load() {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? clean(JSON.parse(raw)) : null
  } catch {
    return null // a broken entry must never stop the presentation
  }
}

export const edited = load()
export const { CHECKED, SOURCES, STATIONS, NEEDS } = edited || DEFAULTS

export function save(c) {
  localStorage.setItem(KEY, JSON.stringify(clean(c)))
}
export function reset() {
  localStorage.removeItem(KEY)
}

// the text of a data.js with this content, to replace app/journey-kpmg/data.js
export function dataFile(c) {
  const { CHECKED, SOURCES, STATIONS, NEEDS } = clean(c)
  const j = (v) => JSON.stringify(v, null, 2)
  return `// The content of the Journey page (KPMG edition), written by Settings > Download data.js on ${new Date().toISOString().slice(0, 10)}.
// Put this file in place of app/journey-kpmg/data.js. Status of a need: sap | covered | partial | open.
// link of a station: "bridge" (we close the gap), "part" (partly), "none" (no gap in the line), "loop" (the open way back)

export const APPS = ${j(APPS)}

export const CHECKED = ${j(CHECKED)}

export const SOURCES = ${j(SOURCES)}

export const STATIONS = ${j(STATIONS)}

export const NEEDS = ${j(NEEDS)}
`
}
