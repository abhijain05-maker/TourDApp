// A review from start to end, without the database: choose the files, run the code checks, ask the AI per group of
// files, check every answer against the diff, remove duplicates, count, and summarise. The service stores the result.
import { createHash } from 'node:crypto'
import { numberedPatch, newLines, selectFiles, countChanges } from './diff.js'
import { runChecks } from './checks.js'
import { ruleApplies } from './glob.js'
import { reviewChunk, writeSummary, addUsage } from './ai.js'
import { DEFAULT_SETTINGS, SEVERITY_IDS, CATEGORY_IDS, severityRank } from './meta.js'
import { mapLimit } from './git/http.js'

const CHUNK_CHARS = 14_000
const CHUNK_FILES = 6
const MAX_RULES_PER_CALL = 60
const PARALLEL_CALLS = 3
const CONFIDENCE = ['low', 'medium', 'high']

export const fingerprint = (f) =>
  createHash('sha256')
    .update([f.ruleCode ?? '', f.file, String(f.snippet ?? '').replace(/\s+/g, ' ').trim()].join('|'))
    .digest('hex')
    .slice(0, 32)

/** Groups files so one AI call stays small: at most CHUNK_FILES files or CHUNK_CHARS characters (one big file alone). */
export function chunkFiles(files) {
  const chunks = []
  let cur = []
  let size = 0
  for (const f of files) {
    const text = numberedPatch(f.patch)
    if (cur.length && (size + text.length > CHUNK_CHARS || cur.length >= CHUNK_FILES)) {
      chunks.push(cur)
      cur = []
      size = 0
    }
    cur.push({ path: f.path, text })
    size += text.length
  }
  if (cur.length) chunks.push(cur)
  return chunks
}

/** The rules for a group of files: those that apply to one of them, the most severe first. */
export function rulesFor(rules, paths) {
  return rules
    .filter((r) => paths.some((p) => ruleApplies(r, p)))
    .sort((a, b) => severityRank(a.severity) - severityRank(b.severity))
    .slice(0, MAX_RULES_PER_CALL)
}

const norm = (p) => String(p ?? '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()

/**
 * Keeps an AI finding only when it points at a real added line of a reviewed file and names a known rule.
 * @returns {object|null}
 */
export function checkFinding(raw, { files, rulesByCode, general, minConfidence = 'medium' }) {
  if (!raw || typeof raw !== 'object') return null
  const wanted = norm(raw.file)
  let file = files.find((f) => norm(f.path) === wanted)
  if (!file && wanted) {
    const hits = files.filter((f) => norm(f.path).endsWith('/' + wanted) || wanted.endsWith('/' + norm(f.path)))
    if (hits.length === 1) file = hits[0]
  }
  if (!file) return null
  const code = String(raw.ruleCode ?? '').trim().toUpperCase()
  const rule = rulesByCode.get(code)
  if (!rule && !(general && code === 'GEN')) return null
  if (CONFIDENCE.indexOf(raw.confidence) < CONFIDENCE.indexOf(minConfidence)) return null

  const lines = newLines(file.patch)
  const added = [...lines.values()].filter((l) => l.type === 'add').map((l) => l.new)
  if (!added.length) return null
  let line = Number(raw.line)
  if (!lines.has(line) || lines.get(line).type !== 'add') {
    // a model is often one or two lines off: take the nearest added line close by
    const near = added.filter((n) => Math.abs(n - line) <= 3).sort((a, b) => Math.abs(a - line) - Math.abs(b - line))[0]
    if (near === undefined) return null
    line = near
  }
  let endLine = Number(raw.endLine)
  if (!Number.isInteger(endLine) || endLine < line) endLine = line
  while (endLine > line && lines.get(endLine)?.type !== 'add') endLine--
  if (endLine - line > 40) endLine = line + 40
  const snippet = []
  for (let n = line; n <= endLine; n++) if (lines.has(n)) snippet.push(lines.get(n).text)

  const severity = SEVERITY_IDS.includes(raw.severity) ? raw.severity : (rule?.severity ?? 'minor')
  const category = CATEGORY_IDS.includes(raw.category) ? raw.category : (rule?.category ?? 'general')
  return {
    ruleCode: rule ? rule.code : 'GEN',
    ruleTitle: rule ? rule.title : 'General finding',
    severity,
    category,
    file: file.path,
    line,
    endLine,
    title: String(raw.title ?? '').trim().slice(0, 300) || rule?.title || 'Finding',
    explanation: String(raw.explanation ?? '').trim().slice(0, 3000),
    suggestion: String(raw.suggestion ?? '').replace(/^```\w*\n?|\n?```$/g, '').slice(0, 6000),
    snippet: snippet.join('\n').slice(0, 4000),
    origin: 'ai',
    confidence: CONFIDENCE.includes(raw.confidence) ? raw.confidence : 'medium',
  }
}

/** One finding per problem: same rule on overlapping lines of a file is the same finding (the AI one wins: it has a fix). */
export function dedupe(findings) {
  const out = []
  const sorted = [...findings].sort((a, b) => (a.origin === b.origin ? 0 : a.origin === 'ai' ? -1 : 1))
  for (const f of sorted) {
    const twin = out.find((o) => o.file === f.file && o.ruleCode === f.ruleCode && f.line <= o.endLine && o.line <= f.endLine)
    if (!twin) out.push(f)
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || severityRank(a.severity) - severityRank(b.severity))
}

export function countFindings(findings) {
  const counts = { blocker: 0, major: 0, minor: 0, info: 0, total: 0 }
  for (const f of findings) {
    if (f.state === 'dismissed') continue
    counts[f.severity] = (counts[f.severity] ?? 0) + 1
    counts.total++
  }
  return counts
}

export const gateOf = (counts, gate = DEFAULT_SETTINGS.gate) =>
  counts.blocker > (gate?.blocker ?? 0) || counts.major > (gate?.major ?? 3) ? 'fail' : 'pass'

export function plainSummary(counts, files) {
  if (!counts.total) return { text: `No findings in ${files} file${files === 1 ? '' : 's'}. The change follows the rules that were checked.`, strengths: [], focus: [] }
  const parts = SEVERITY_IDS.filter((s) => counts[s]).map((s) => `${counts[s]} ${s}`)
  return {
    text: `${counts.total} finding${counts.total === 1 ? '' : 's'} in ${files} file${files === 1 ? '' : 's'} (${parts.join(', ')}).${counts.blocker ? ' Fix the blockers before merging.' : ''}`,
    strengths: [],
    focus: [],
  }
}

/**
 * @param {object} args
 * @param {object} args.change what a connector's change() returned
 * @param {object[]} args.rules enabled rules
 * @param {object} [args.settings]
 * @param {Function|null} args.complete the provider's complete(), or null for the code checks only
 * @param {(p:{progress:number, phase:string})=>Promise<void>|void} [args.onProgress]
 */
export async function runReview({ change, rules, settings = {}, complete, model, signal, onProgress = () => {} }) {
  const s = { ...DEFAULT_SETTINGS, ...settings, gate: { ...DEFAULT_SETTINGS.gate, ...(settings.gate ?? {}) } }
  const { keep, skipped } = selectFiles(change.files, { skip: s.skip, maxFiles: s.maxFiles })
  const usage = { inputTokens: 0, outputTokens: 0, calls: 0 }
  const rulesByCode = new Map(rules.map((r) => [String(r.code).toUpperCase(), r]))

  await onProgress({ progress: 15, phase: `Checking ${keep.length} file${keep.length === 1 ? '' : 's'} against the patterns` })
  const found = runChecks(keep, rules)

  if (complete && keep.length) {
    const chunks = chunkFiles(keep)
    let done = 0
    await mapLimit(chunks, PARALLEL_CALLS, async (chunk) => {
      const chunkRules = rulesFor(rules, chunk.map((f) => f.path))
      const res = await reviewChunk({ complete, change, rules: chunkRules, files: chunk, general: s.general, model, signal })
      addUsage(usage, res.usage)
      const chunkFilesFull = keep.filter((f) => chunk.some((c) => c.path === f.path))
      for (const raw of res.findings) {
        const f = checkFinding(raw, { files: chunkFilesFull, rulesByCode, general: s.general, minConfidence: s.minConfidence })
        if (f) found.push(f)
      }
      done++
      await onProgress({ progress: 15 + Math.round((75 * done) / chunks.length), phase: `AI review: ${done} of ${chunks.length} part${chunks.length === 1 ? '' : 's'} done` })
    })
  }

  const findings = dedupe(found).map((f) => ({ ...f, fingerprint: fingerprint(f), state: 'open' }))
  const counts = countFindings(findings)
  let summary = plainSummary(counts, keep.length)
  if (complete && keep.length) {
    await onProgress({ progress: 93, phase: 'Writing the summary' })
    try {
      const facts = {
        change: { title: change.title, files: keep.length, commits: change.commits?.length ?? 0 },
        counts,
        findings: findings.slice(0, 60).map((f) => ({ rule: f.ruleCode, severity: f.severity, category: f.category, title: f.title, file: f.file })),
      }
      const res = await writeSummary({ complete, facts, model, signal })
      addUsage(usage, res.usage)
      if (res.summary.text) summary = res.summary
    } catch {
      /* the plain summary stays */
    }
  }

  const reviewed = keep.map((f) => ({ path: f.path, oldPath: f.oldPath ?? null, status: f.status, patch: f.patch, ...countChanges(f.patch) }))
  const totals = reviewed.reduce((t, f) => ({ additions: t.additions + f.additions, deletions: t.deletions + f.deletions }), { additions: 0, deletions: 0 })
  return {
    files: reviewed,
    skipped,
    findings,
    counts,
    gate: gateOf(counts, s.gate),
    summary,
    usage,
    rulesUsed: rules.length,
    ...totals,
  }
}
