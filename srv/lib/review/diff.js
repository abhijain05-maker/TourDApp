// Unified diffs: parse a file's patch into hunks with line numbers, and print it for the model with the new line
// numbers in front, so a finding can name the line it is about.
import { createTwoFilesPatch } from 'diff'
import { DEFAULT_SKIP } from './meta.js'
import { matchesAny } from './glob.js'

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/

/**
 * @param {string} patch the part of a unified diff after the file headers (GitHub's `patch`), or a whole file diff
 * @returns {{header:string, lines:{type:'add'|'del'|'ctx', text:string, old:number|null, new:number|null}[]}[]}
 */
export function parsePatch(patch) {
  const hunks = []
  let cur = null
  let oldNo = 0
  let newNo = 0
  const body = String(patch ?? '').replace(/\r?\n$/, '')
  for (const raw of body ? body.split('\n') : []) {
    const m = HUNK.exec(raw)
    if (m) {
      oldNo = Number(m[1])
      newNo = Number(m[3])
      cur = { header: raw, oldStart: oldNo, newStart: newNo, lines: [] }
      hunks.push(cur)
      continue
    }
    if (!cur) continue
    if (raw.startsWith('\\')) continue // "\ No newline at end of file"
    const sign = raw[0]
    const text = raw.slice(1).replace(/\r$/, '')
    if (sign === '+') cur.lines.push({ type: 'add', text, old: null, new: newNo++ })
    else if (sign === '-') cur.lines.push({ type: 'del', text, old: oldNo++, new: null })
    else if (sign === ' ' || raw === '') cur.lines.push({ type: 'ctx', text, old: oldNo++, new: newNo++ })
  }
  return hunks
}

/** The patch of a file from its two versions (Azure DevOps gives no patches). */
export function makePatch(path, before, after, context = 3) {
  const text = createTwoFilesPatch(path, path, before ?? '', after ?? '', '', '', { context })
  const at = text.indexOf('\n@@')
  return at < 0 ? '' : text.slice(at + 1)
}

export function countChanges(patch) {
  let additions = 0
  let deletions = 0
  for (const h of parsePatch(patch))
    for (const l of h.lines) {
      if (l.type === 'add') additions++
      else if (l.type === 'del') deletions++
    }
  return { additions, deletions }
}

/** Lines of the new file the diff shows (added and context), by number. */
export function newLines(patch) {
  const out = new Map()
  for (const h of parsePatch(patch)) for (const l of h.lines) if (l.new !== null) out.set(l.new, l)
  return out
}

/**
 * The file as the model reads it: one line per diff line, "  41 + text" for added lines, "  40   text" for context,
 * "     - text" for removed lines (no new number: a finding cannot point at them).
 */
export function numberedPatch(patch) {
  const out = []
  for (const h of parsePatch(patch)) {
    out.push(h.header.replace(/@@(.*)$/, '@@'))
    for (const l of h.lines) {
      if (l.type === 'del') out.push(`      - ${l.text}`)
      else out.push(`${String(l.new).padStart(5)} ${l.type === 'add' ? '+' : ' '} ${l.text}`)
    }
  }
  return out.join('\n')
}

/** Splits the changed files into the ones to review and the ones skipped, with the reason. */
export function selectFiles(files, { skip = [], maxFiles = 80, maxPatch = 60_000 } = {}) {
  const patterns = [...DEFAULT_SKIP, ...skip]
  const keep = []
  const skipped = []
  for (const f of files) {
    if (f.status === 'removed') skipped.push({ path: f.path, reason: 'deleted' })
    else if (f.binary) skipped.push({ path: f.path, reason: 'binary' })
    else if (matchesAny(f.path, patterns)) skipped.push({ path: f.path, reason: 'skip pattern' })
    else if (!f.patch) skipped.push({ path: f.path, reason: f.tooLarge ? 'too large' : 'no text changes' })
    else if (f.patch.length > maxPatch) skipped.push({ path: f.path, reason: 'too large' })
    else if (keep.length >= maxFiles) skipped.push({ path: f.path, reason: 'file limit' })
    else keep.push(f)
  }
  return { keep, skipped }
}
