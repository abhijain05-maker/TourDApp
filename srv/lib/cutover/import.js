// Reading an existing runbook from a spreadsheet (.xlsx or .csv) into cutover tasks. Teams usually have one: columns like
// Phase, Activity, Owner, Duration, Predecessor. Nothing here guesses with a model: columns are recognised by the names of
// their headers, durations by their shape ("90", "1h 30m", "1:30", "PT2H"), phases by their words, and a section row (a row
// with one cell, such as "Pre-deployment") sets the phase of the rows below. What the sheet does not say is left empty, and
// an AI may fill it in (srv/lib/llm/runbook-import.js) when the person asks for it. Pure functions, no database.
import { readXlsx } from '../qtest/xlsx.js'
import { parseCsv } from '../qtest/csv.js'

export const MAX_TASKS = 1000
const MAX_SHEET_ROWS = 5000

export const FIELDS = [
  'no',
  'task',
  'phase',
  'owner',
  'minutes',
  'start',
  'end',
  'depends',
  'detail',
  'rollback',
  'note',
]

// header text (lower case, punctuation removed) -> field. The first field whose pattern fits wins.
const HEADERS = [
  [
    'no',
    /^(no|nr|num|number|id|seq|sequence|item|ref|step (no|nr|number)|task (no|nr|number|id)|line)$/,
  ],
  [
    'rollback',
    /^(roll ?back|fall ?back|back ?out|undo|contingency)( (plan|steps?|action|procedure))?$/,
  ],
  [
    'depends',
    /^(depends on|dependency|dependencies|predecessors?|pre ?req(uisite)?s?|preceded by|waits for|after task|prerequisite task)$/,
  ],
  ['start', /^((planned |scheduled )?start( time| date)?|begin|from)$/],
  ['end', /^((planned |scheduled )?(end|finish)( time| date)?|until)$/],
  [
    'minutes',
    /^((planned |estimated |est )?(duration|time|effort|length)( ?(min|mins|minutes|h|hrs|hours))?|minutes|mins?|hours|hrs|duration (min|mins|minutes|h|hrs|hours))$/,
  ],
  [
    'owner',
    /^(task |activity )?(owner|responsible|resp|assignee|assigned( to)?|who|executor|performed by|accountable|team|person)$/,
  ],
  ['phase', /^(cutover )?(phase|stage|section|group|category|workstream|work stream|block|wave)$/],
  ['note', /^(notes?|comments?|remarks?)$/],
  [
    'task',
    /^((cutover |cut over )?(task|activity|activities|action|step|title|name|summary)( (name|description|title))?|description of (the )?(task|activity)|activity description)$/,
  ],
  ['detail', /^(steps|details?|instructions?|procedure|how|work instructions?|description)$/],
]

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[()\[\]:*_-]/g, ' ') // a hyphen is a space: "Roll-back", "Post-Go-Live"
    .replace(/[^a-z0-9\s#/.]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const cell = (row, i) => (i === undefined || i < 0 ? '' : String(row[i] ?? '').trim())

/** Which field a header names, or null. */
export function fieldOfHeader(header) {
  const h = norm(header).replace(/^#$/, 'no')
  if (!h) return null
  for (const [field, re] of HEADERS) if (re.test(h)) return field
  return null
}

/** 'hours' when a header says that bare numbers are hours. */
const unitOfHeader = (header) => (/\b(h|hrs?|hours?)\b/.test(norm(header)) ? 'hours' : 'minutes')

// ---- durations and times -----------------------------------------------------------------------------------------

const UNIT = {
  d: 8 * 60,
  day: 8 * 60,
  days: 8 * 60,
  h: 60,
  hr: 60,
  hrs: 60,
  hour: 60,
  hours: 60,
  m: 1,
  min: 1,
  mins: 1,
  minute: 1,
  minutes: 1,
}

/**
 * A duration in minutes, or null. A bare number is minutes (hours when the header says so). A number below 1 without a unit
 * is what Excel stores for a duration cell: a part of a day. A day counts as 8 working hours.
 */
export function parseMinutes(value, unit = 'minutes') {
  const s = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(',', '.')
  if (!s) return null
  let m = /^p(?:(\d+)d)?(?:t(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m)?)?$/.exec(s)
  if (m && s.length > 1) return Math.round((+m[1] || 0) * 480 + (+m[2] || 0) * 60 + (+m[3] || 0))
  m = /^(\d+):(\d{2})(?::\d{2})?$/.exec(s)
  if (m) return +m[1] * 60 + +m[2]
  let total = 0
  let found = false
  for (const t of s.matchAll(/(\d+(?:\.\d+)?)\s*(days?|d|hours?|hrs?|h|minutes?|mins?|m)\b/g)) {
    total += parseFloat(t[1]) * UNIT[t[2]]
    found = true
  }
  if (found) return Math.round(total)
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = parseFloat(s)
    if (n > 0 && n < 1 && unit === 'minutes') return Math.round(n * 1440)
    return Math.round(n * (unit === 'hours' ? 60 : 1))
  }
  return null
}

/** A date and time as milliseconds (an Excel date number or a date text), a time of the day in minutes, or nothing. */
export function parseWhen(value) {
  const s = String(value ?? '').trim()
  if (!s) return null
  const hm = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s)
  if (hm) return { day: +hm[1] * 60 + +hm[2] }
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = parseFloat(s)
    if (n > 0 && n < 1) return { day: Math.round(n * 1440) }
    if (n > 20000 && n < 80000) return { ms: Math.round((n - 25569) * 86_400_000) }
    return null
  }
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : { ms: t }
}

/** Minutes between a start and an end, when both are dates, or both times of a day (an end before the start is the next day). */
export function minutesBetween(start, end) {
  const a = parseWhen(start)
  const b = parseWhen(end)
  if (!a || !b) return null
  if (a.ms !== undefined && b.ms !== undefined)
    return Math.max(0, Math.round((b.ms - a.ms) / 60_000))
  if (a.day !== undefined && b.day !== undefined) return (b.day - a.day + 1440) % 1440
  return null
}

// ---- phases ------------------------------------------------------------------------------------------------------

// words -> phase id; the first that fits wins, so the order matters ("post-deployment" is not "deployment")
const PHASE_WORDS = [
  ['rollback', /roll ?back|fall ?back|back ?out/],
  ['hypercare', /hyper ?care|post ?go ?live|after go ?live|stabili[sz]ation|early life/],
  ['decide', /go ?\/? ?no ?-? ?go|decision|gng|sign ?off|approval/],
  ['freeze', /freeze|lock down|lockdown/],
  ['post', /\bpost\b|\bpost-|after (the )?(deploy|cutover|migration)|follow ?up|post ?cutover/],
  ['prepare', /\bpre\b|\bpre-|prepar|before|set ?up|readiness|kick ?off|planning/],
  ['verify', /verif|test|validat|smoke|uat|acceptance|check/],
  ['execute', /deploy|execut|migrat|cut ?over|go ?live|implement|install|transport|activat|run/],
]

/** The phase id a text names ("Pre-Deployment" -> "prepare"), or null. */
export function phaseOf(text) {
  const t = norm(text)
  if (!t) return null
  for (const [id, re] of PHASE_WORDS) if (re.test(t)) return id
  return null
}

// ---- reading the file --------------------------------------------------------------------------------------------

/**
 * @param {{format: 'xlsx'|'csv', content: string, sheet?: string}} args content is base64 for xlsx, text for csv
 * @returns {{sheets: string[], sheet: string, rows: string[][]}}
 */
export function readSheets({ format, content, sheet }) {
  let sheets
  if (format === 'xlsx') {
    try {
      sheets = readXlsx(Buffer.from(String(content ?? ''), 'base64'))
    } catch (e) {
      throw new Error(e.message)
    }
  } else if (format === 'csv') sheets = [{ name: 'csv', rows: parseCsv(String(content ?? '')) }]
  else throw new Error('Use an .xlsx or a .csv file')
  sheets = sheets.filter((s) => s.rows.length)
  if (!sheets.length) throw new Error('The file has no rows')
  const names = sheets.map((s) => s.name)
  let chosen = sheet ? sheets.find((s) => s.name === sheet) : null
  if (sheet && !chosen) throw new Error(`The file has no sheet "${sheet}"`)
  if (!chosen) {
    // the sheet whose headers say the most; help and readme sheets are not a runbook
    const scored = sheets
      .filter((s) => !/^(help|readme|info|about|legend|lists?|summary)$/i.test(s.name))
      .map((s) => ({ s, score: headerScore(s.rows).score * 1000 + Math.min(s.rows.length, 999) }))
      .sort((a, b) => b.score - a.score)
    chosen = (scored[0] ?? { s: sheets[0] }).s
  }
  return { sheets: names, sheet: chosen.name, rows: chosen.rows.slice(0, MAX_SHEET_ROWS) }
}

/** The header row: the one among the first twelve rows with the most recognised names (at least two, one of them the task). */
function headerScore(rows) {
  let best = { row: -1, score: 0, columns: {} }
  rows.slice(0, 12).forEach((r, i) => {
    const columns = {}
    r.forEach((h, c) => {
      const f = fieldOfHeader(h)
      if (f && columns[f] === undefined) columns[f] = c
    })
    const score = Object.keys(columns).length
    if (score > best.score) best = { row: i, score, columns }
  })
  if (best.columns.detail !== undefined && best.columns.task === undefined) {
    // a sheet with only "Description": that is the task
    best.columns.task = best.columns.detail
    delete best.columns.detail
  }
  return best.columns.task !== undefined && best.score >= 2
    ? best
    : { row: -1, score: 0, columns: {} }
}

/**
 * @param {string[][]} rows
 * @param {{headerRow?: number, columns?: Record<string, number>}} [override] a person's (or an AI's) choice of columns
 */
export function mapColumns(rows, override) {
  const found = headerScore(rows)
  const headerRow = override?.headerRow ?? found.row
  const columns = override?.columns ? { ...override.columns } : found.columns
  for (const k of Object.keys(columns)) if (!(columns[k] >= 0)) delete columns[k]
  const headers = (rows[headerRow] ?? rows[0] ?? []).map((h) => String(h ?? '').trim())
  return {
    headerRow,
    columns,
    headers,
    recognised: Object.keys(columns).length,
    detected: found.row >= 0,
  }
}

/**
 * @param {string[][]} rows
 * @param {{headerRow: number, columns: Record<string, number>, headers?: string[]}} map
 */
export function buildTasks(rows, map) {
  const { headerRow, columns, headers = [] } = map
  const warnings = []
  const unit = unitOfHeader(headers[columns.minutes] ?? '')
  const tasks = []
  const keys = new Map() // "no" text -> task index
  const rawDeps = []
  const unmappedPhases = new Set()
  let section = null
  let suggestedStart = null

  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r] ?? []
    const filled = row.map((v, i) => [i, String(v ?? '').trim()]).filter(([, v]) => v)
    if (!filled.length) continue
    if (filled.length === 1 && headerRow >= 0) {
      // a row with one cell is a heading: "Pre-deployment"
      const p = phaseOf(filled[0][1])
      if (p) {
        section = p
        continue
      }
    }
    const title = cell(row, columns.task)
    if (!title) {
      if (filled.length > 1) warnings.push(`Row ${r + 1} has no task text and was left out.`)
      continue
    }
    if (norm(title) === norm(headers[columns.task])) continue // a repeated header row
    const phaseText = cell(row, columns.phase)
    let phase = phaseText ? phaseOf(phaseText) : section
    if (phaseText && !phase) unmappedPhases.add(phaseText)
    const start = cell(row, columns.start)
    const end = cell(row, columns.end)
    let minutes = parseMinutes(cell(row, columns.minutes), unit)
    if (minutes === null) minutes = minutesBetween(start, end)
    const when = parseWhen(start)
    if (suggestedStart === null && when?.ms !== undefined)
      suggestedStart = new Date(when.ms).toISOString()
    const no = cell(row, columns.no)
    if (no) keys.set(no, tasks.length)
    rawDeps.push(cell(row, columns.depends))
    tasks.push({
      row: r + 1,
      no,
      phase: phase ?? null,
      title: title.slice(0, 300),
      detail: cell(row, columns.detail).slice(0, 4000),
      rollback: cell(row, columns.rollback).slice(0, 2000),
      owner: cell(row, columns.owner).slice(0, 120),
      minutes,
      note: cell(row, columns.note).slice(0, 2000),
      dependsOn: null,
      phaseFrom: phase ? (phaseText ? 'sheet' : 'section') : 'none',
    })
    if (tasks.length > MAX_TASKS) throw new Error(`The sheet has more than ${MAX_TASKS} tasks`)
  }

  // dependencies: a number is the "no" of another task (or its place in the list), a text is its title
  const byTitle = new Map(tasks.map((t, i) => [norm(t.title), i]))
  const unknown = new Set()
  rawDeps.forEach((text, i) => {
    if (!text) return
    const list = []
    for (const token of text
      .split(/[,;\n]+/)
      .map((t) => t.trim())
      .filter(Boolean)) {
      let at = keys.get(token)
      if (at === undefined && byTitle.has(norm(token))) at = byTitle.get(norm(token))
      if (at === undefined && /^\d+$/.test(token) && !keys.size) at = Number(token) - 1
      if (at === undefined || at === i || at < 0 || at >= tasks.length) unknown.add(token)
      else if (!list.includes(at)) list.push(at)
    }
    tasks[i].dependsOn = list
  })
  if (unknown.size)
    warnings.push(
      `Predecessors that are not a task of the sheet were ignored: ${[...unknown].slice(0, 6).join(', ')}.`,
    )
  if (unmappedPhases.size)
    warnings.push(
      `Phases that could not be matched: ${[...unmappedPhases].slice(0, 6).join(', ')}.`,
    )
  const noTime = tasks.filter((t) => t.minutes === null).length
  if (noTime) warnings.push(`${noTime} task(s) have no duration and get 10 minutes.`)
  return { tasks, warnings, suggestedStart }
}

/**
 * Reads a file into tasks: the sheet, the columns (the person's or the detected ones) and the tasks.
 * @returns {{sheets: string[], sheet: string, rows: string[][], map: object, tasks: object[], warnings: string[], suggestedStart: string|null}}
 */
export function parseRunbook({ format, content, sheet, mapping }) {
  const read = readSheets({ format, content, sheet })
  const map = mapColumns(read.rows, mapping)
  if (map.columns.task === undefined)
    return {
      ...read,
      map,
      tasks: [],
      warnings: ['No column with the task text was found. Choose it below.'],
      suggestedStart: null,
    }
  const built = buildTasks(read.rows, map)
  return { ...read, map, ...built }
}

/** Puts a phase on the tasks that have none: `byIndex` is an AI's answer, the rest get `fallback`. */
export function applyPhases(tasks, byIndex = {}, fallback = 'execute') {
  let guessed = 0
  let fallbackUsed = 0
  for (const [i, t] of tasks.entries()) {
    if (t.phase) continue
    if (byIndex[i]) {
      t.phase = byIndex[i]
      t.phaseFrom = 'ai'
      guessed++
    } else {
      t.phase = fallback
      t.phaseFrom = 'default'
      fallbackUsed++
    }
  }
  return { guessed, fallbackUsed }
}
