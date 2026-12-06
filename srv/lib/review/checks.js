// The code pass of a review: rules with a `check` pattern run on the added lines of the files they apply to. Free,
// instant and always the same answer; the AI pass adds what a pattern cannot see.
import { parsePatch } from './diff.js'
import { ruleApplies } from './glob.js'

const MAX_PER_RULE_FILE = 5

/** A rule's pattern as a RegExp, or null when it has none or it is not valid. */
export function checkPattern(rule) {
  if (!rule.check) return null
  try {
    return new RegExp(rule.check, String(rule.checkFlags ?? '').replace(/[^imsu]/g, ''))
  } catch {
    return null
  }
}

/** Says why a pattern cannot be used, or nothing. */
export function checkProblem(check, flags) {
  if (!check) return null
  try {
    new RegExp(check, String(flags ?? '').replace(/[^imsu]/g, ''))
    return null
  } catch (e) {
    return `The check pattern is not a valid regular expression: ${e.message}`
  }
}

/**
 * @param {{path:string, patch:string}[]} files
 * @param {object[]} rules
 * @returns {object[]} findings (without fingerprints)
 */
export function runChecks(files, rules) {
  const findings = []
  const active = rules.map((r) => ({ rule: r, re: checkPattern(r) })).filter((x) => x.re)
  for (const file of files) {
    const added = []
    for (const h of parsePatch(file.patch)) for (const l of h.lines) if (l.type === 'add') added.push(l)
    if (!added.length) continue
    for (const { rule, re } of active) {
      if (!ruleApplies(rule, file.path)) continue
      let hits = 0
      for (const l of added) {
        re.lastIndex = 0
        if (!re.test(l.text)) continue
        findings.push({
          ruleCode: rule.code,
          ruleTitle: rule.title,
          severity: rule.severity,
          category: rule.category,
          file: file.path,
          line: l.new,
          endLine: l.new,
          title: rule.title,
          explanation: rule.description ?? '',
          suggestion: '',
          snippet: l.text.trim().slice(0, 400),
          origin: 'check',
          confidence: 'medium',
        })
        if (++hits >= MAX_PER_RULE_FILE) break
      }
    }
  }
  return findings
}
