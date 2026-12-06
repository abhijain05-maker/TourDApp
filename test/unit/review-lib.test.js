import { describe, it, expect } from 'vitest'
import { unzlibSync } from 'fflate'
import { parseRepoUrl } from '../../srv/lib/review/git/url.js'
import { matchesAny, ruleApplies } from '../../srv/lib/review/glob.js'
import { parsePatch, makePatch, numberedPatch, selectFiles, newLines } from '../../srv/lib/review/diff.js'
import { runChecks } from '../../srv/lib/review/checks.js'
import { PACKS } from '../../srv/lib/review/packs.js'
import { extractText, splitSections, draftRulesWithoutAi } from '../../srv/lib/review/guidelines.js'
import { runReview, checkFinding, dedupe, chunkFiles, gateOf } from '../../srv/lib/review/engine.js'
import { RULES_SCHEMA, REVIEW_SCHEMA, SUMMARY_SCHEMA, proposeRules } from '../../srv/lib/review/ai.js'
import { encrypt, decrypt } from '../../srv/lib/review/secret.js'
import { PdfDoc, wrap, winAnsi } from '../../srv/lib/review/pdf.js'
import { reviewPdf, reviewMarkdown } from '../../srv/lib/review/report.js'
import { createHash } from 'node:crypto'

const PATCH = [
  '@@ -1,4 +1,6 @@',
  " const cds = require('@sap/cds')",
  "-const url = 'x'",
  "+const apiKey = 'AIzaSyD0123456789abcdef'",
  "+const url = 'https://my.s4hana.ondemand.com/sap/opu'",
  ' module.exports = srv => {',
  "+  console.log('hi')",
  '   return srv',
  ' }',
].join('\n')

describe('repository addresses', () => {
  it('reads GitHub addresses in every form', () => {
    for (const u of ['https://github.com/acme/shop', 'github.com/acme/shop.git', 'git@github.com:acme/shop.git', 'https://github.com/acme/shop/pull/12']) {
      expect(parseRepoUrl(u)).toMatchObject({ provider: 'github', apiBase: 'https://api.github.com', owner: 'acme', repo: 'shop' })
    }
  })

  it('reads Azure DevOps addresses (cloud, old cloud, SSH, server)', () => {
    expect(parseRepoUrl('https://acme@dev.azure.com/acme/Sales%20App/_git/orders')).toMatchObject({ provider: 'azure', apiBase: 'https://dev.azure.com/acme', owner: 'acme', space: 'Sales App', repo: 'orders' })
    expect(parseRepoUrl('https://acme.visualstudio.com/Sales/_git/orders')).toMatchObject({ provider: 'azure', apiBase: 'https://acme.visualstudio.com', space: 'Sales', repo: 'orders' })
    expect(parseRepoUrl('git@ssh.dev.azure.com:v3/acme/Sales/orders')).toMatchObject({ provider: 'azure', apiBase: 'https://dev.azure.com/acme', space: 'Sales', repo: 'orders' })
    const env = { REVIEW_GIT_HOSTS: 'tfs.acme.local' }
    expect(parseRepoUrl('https://tfs.acme.local/tfs/Default/Sales/_git/orders', { env })).toMatchObject({ provider: 'azure', apiBase: 'https://tfs.acme.local/tfs/Default', owner: 'tfs/Default', space: 'Sales' })
  })

  it('refuses unknown hosts and incomplete addresses', () => {
    expect(() => parseRepoUrl('https://evil.example.com/a/b')).toThrow(/not a known Git host/)
    expect(() => parseRepoUrl('https://dev.azure.com/acme/Sales')).toThrow(/_git/)
    expect(() => parseRepoUrl('https://github.com/acme')).toThrow(/owner/)
    expect(() => parseRepoUrl('')).toThrow()
    expect(parseRepoUrl('https://git.acme.com/team/app', { env: { REVIEW_GIT_HOSTS: 'git.acme.com' } }).apiBase).toBe('https://git.acme.com/api/v3')
  })
})

describe('file patterns', () => {
  it('matches like .gitignore', () => {
    expect(matchesAny('package-lock.json', ['**/package-lock.json'])).toBe(true)
    expect(matchesAny('app/package-lock.json', ['**/package-lock.json'])).toBe(true)
    expect(matchesAny('gen/srv/x.js', ['gen/**'])).toBe(true)
    expect(matchesAny('src/gen/x.js', ['gen/**'])).toBe(false)
    expect(matchesAny('a/b/c.min.js', '*.min.js')).toBe(true)
    expect(matchesAny('app/view/Main.view.xml', ['**/*.{view,fragment}.xml'])).toBe(true)
    expect(ruleApplies({ appliesTo: '' }, 'x.js')).toBe(true)
    expect(ruleApplies({ appliesTo: 'srv/**/*.js, **/*.cds' }, 'db/schema.cds')).toBe(true)
    expect(ruleApplies({ appliesTo: 'srv/**/*.js' }, 'app/x.js')).toBe(false)
  })
})

describe('diffs', () => {
  it('parses a patch with new line numbers', () => {
    const [h] = parsePatch(PATCH)
    expect(h.lines.filter((l) => l.type === 'add').map((l) => l.new)).toEqual([2, 3, 5])
    expect(newLines(PATCH).get(4).text).toBe(' module.exports = srv => {'.slice(1))
    expect(numberedPatch(PATCH)).toContain('    2 + const apiKey')
    expect(numberedPatch(PATCH)).toContain('      - const url')
  })

  it('makes a patch from two versions (Azure DevOps)', () => {
    const patch = makePatch('a.js', 'one\ntwo\nthree\n', 'one\n2\nthree\nfour\n')
    expect(patch.startsWith('@@')).toBe(true)
    const adds = parsePatch(patch)[0].lines.filter((l) => l.type === 'add').map((l) => [l.new, l.text])
    expect(adds).toEqual([[2, '2'], [4, 'four']])
  })

  it('skips lock files, binaries, deleted and big files', () => {
    const { keep, skipped } = selectFiles([
      { path: 'srv/a.js', patch: PATCH, status: 'modified' },
      { path: 'package-lock.json', patch: PATCH, status: 'modified' },
      { path: 'logo.png', patch: '', binary: true, status: 'added' },
      { path: 'old.js', patch: '', status: 'removed' },
      { path: 'srv/b.js', patch: 'x'.repeat(70_000), status: 'modified' },
    ])
    expect(keep.map((f) => f.path)).toEqual(['srv/a.js'])
    expect(Object.fromEntries(skipped.map((s) => [s.path, s.reason]))).toEqual({ 'package-lock.json': 'skip pattern', 'logo.png': 'binary', 'old.js': 'deleted', 'srv/b.js': 'too large' })
  })
})

describe('rule packs and code checks', () => {
  const rules = PACKS.flatMap((p) => p.rules)

  it('every pack rule has a unique code and a valid pattern', () => {
    expect(new Set(rules.map((r) => r.code)).size).toBe(rules.length)
    for (const r of rules.filter((x) => x.check)) expect(() => new RegExp(r.check, r.checkFlags ?? '')).not.toThrow()
  })

  it('finds secrets, system URLs and console logs on added lines only', () => {
    const found = runChecks([{ path: 'srv/cat-service.js', patch: PATCH }], rules)
    const codes = found.map((f) => `${f.ruleCode}@${f.line}`)
    expect(codes).toContain('SEC-001@2')
    expect(codes).toContain('SEC-004@3')
    expect(codes).toContain('CAP-003@5')
    expect(found.every((f) => f.origin === 'check')).toBe(true)
  })

  it('pack patterns hit their bad examples and not their good ones', () => {
    for (const r of rules.filter((x) => x.check && x.examples)) {
      const re = new RegExp(r.check, r.checkFlags ?? '')
      expect(re.test(r.examples.bad), `${r.code} bad`).toBe(true)
      expect(re.test(r.examples.good), `${r.code} good`).toBe(false)
    }
  })
})

describe('guideline documents', () => {
  const MD = ['# Coding guideline', 'Intro text.', '## Security', '- Passwords must never be stored in code.', '- Always validate input on the server.', '## Naming', 'Entity names should be plural nouns. We like coffee.'].join('\n')

  it('reads Markdown and splits it into sections', () => {
    const { text, kind } = extractText('guide.md', Buffer.from(MD).toString('base64'))
    expect(kind).toBe('md')
    expect(splitSections(text).map((s) => s.title)).toEqual(['Coding guideline', 'Security', 'Naming'])
  })

  it('drafts rules from must / should sentences without AI', () => {
    const rules = draftRulesWithoutAi(MD, { docName: 'guide.md' })
    expect(rules.map((r) => r.title)).toEqual(['Passwords must never be stored in code', 'Always validate input on the server', 'Entity names should be plural nouns'])
    expect(rules[0]).toMatchObject({ category: 'security', severity: 'blocker', source: 'guide.md › Security' })
    expect(rules[2]).toMatchObject({ category: 'naming', severity: 'minor' })
  })

  it('reads a Word document and a simple PDF', async () => {
    const { zipSync, strToU8, zlibSync } = await import('fflate')
    const docXml = `<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Security</w:t></w:r></w:p><w:p><w:pPr><w:numPr/></w:pPr><w:r><w:t>Tokens must not be logged &amp; kept.</w:t></w:r></w:p></w:body></w:document>`
    const docx = zipSync({ 'word/document.xml': strToU8(docXml), '[Content_Types].xml': strToU8('<x/>') })
    expect(extractText('g.docx', Buffer.from(docx).toString('base64')).text).toBe('# Security\n\n- Tokens must not be logged & kept.')

    const stream = Buffer.from(zlibSync(Buffer.from('BT /F1 12 Tf 50 700 Td (Code must be reviewed before merging.) Tj ET BT 50 680 Td [(Never ) -300 (commit secrets.)] TJ ET')))
    const pdf = Buffer.concat([Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), stream, Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1')])
    const out = extractText('g.pdf', pdf.toString('base64'))
    expect(out.text).toBe('Code must be reviewed before merging.\nNever commit secrets.')
    expect(out.warning).toMatch(/Little readable text/)
  })

  it('refuses what it cannot read', () => {
    expect(() => extractText('a.doc', 'AAAA')).toThrow(/docx/)
    expect(() => extractText('a.exe', 'AAAA')).toThrow(/Upload a PDF/)
    expect(() => extractText('x', '   ', { isText: true })).toThrow(/No text/)
  })
})

describe('AI schemas follow strict structured output', () => {
  const strict = (s, path = '$') => {
    if (s.type === 'object') {
      expect(s.additionalProperties, path).toBe(false)
      expect([...s.required].sort(), path).toEqual(Object.keys(s.properties).sort())
      for (const [k, v] of Object.entries(s.properties)) strict(v, `${path}.${k}`)
    }
    if (s.type === 'array') strict(s.items, `${path}[]`)
  }
  it('rules, review and summary', () => {
    strict(RULES_SCHEMA)
    strict(REVIEW_SCHEMA)
    strict(SUMMARY_SCHEMA)
  })

  it('proposes rules with unique codes', async () => {
    const complete = async () => ({ text: JSON.stringify({ rules: [{ code: 'SEC-001', title: 'No secrets', description: 'd', severity: 'blocker', category: 'security', appliesTo: '', source: 'Security', bad: 'k="x"', good: '' }, { code: 'SEC-001', title: 'Validate input', description: '', severity: 'huge', category: 'nope', appliesTo: '', source: '', bad: '', good: '' }] }), usage: {} })
    const { rules } = await proposeRules({ complete, text: 'abc', docName: 'G.pdf' })
    expect(rules.map((r) => r.code)).toEqual(['SEC-001', 'SEC-002'])
    expect(rules[1]).toMatchObject({ severity: 'major', category: 'general', source: 'G.pdf' })
    expect(rules[0].examples).toEqual({ bad: 'k="x"', good: '' })
  })
})

describe('review engine', () => {
  const file = { path: 'srv/cat-service.js', patch: PATCH, status: 'modified' }
  const rules = [
    { code: 'SEC-001', title: 'No credentials', severity: 'blocker', category: 'security', check: PACKS[0].rules[0].check, checkFlags: 'i' },
    { code: 'CAP-003', title: 'Use cds.log', severity: 'minor', category: 'maintainability', appliesTo: 'srv/**/*.js' },
  ]
  const rulesByCode = new Map(rules.map((r) => [r.code, r]))

  it('keeps only findings on added lines of reviewed files with known rules', () => {
    const ok = checkFinding({ ruleCode: 'cap-003', file: 'cat-service.js', line: 6, endLine: 6, severity: 'minor', category: 'maintainability', title: 't', explanation: 'e', suggestion: "  cds.log('x').info('hi')", confidence: 'high' }, { files: [file], rulesByCode, general: false })
    expect(ok).toMatchObject({ ruleCode: 'CAP-003', file: 'srv/cat-service.js', line: 5, snippet: "  console.log('hi')" })
    expect(checkFinding({ ruleCode: 'XYZ-1', file: file.path, line: 5, confidence: 'high' }, { files: [file], rulesByCode, general: false })).toBeNull()
    expect(checkFinding({ ruleCode: 'GEN', file: file.path, line: 5, confidence: 'high' }, { files: [file], rulesByCode, general: true })).toMatchObject({ ruleCode: 'GEN' })
    expect(checkFinding({ ruleCode: 'CAP-003', file: 'other.js', line: 5, confidence: 'high' }, { files: [file], rulesByCode })).toBeNull()
    expect(checkFinding({ ruleCode: 'CAP-003', file: file.path, line: 50, confidence: 'high' }, { files: [file], rulesByCode })).toBeNull()
    expect(checkFinding({ ruleCode: 'CAP-003', file: file.path, line: 5, confidence: 'low' }, { files: [file], rulesByCode })).toBeNull()
  })

  it('merges a pattern finding and an AI finding on the same line', () => {
    const a = { ruleCode: 'SEC-001', file: 'x', line: 2, endLine: 2, origin: 'check', severity: 'blocker' }
    const b = { ruleCode: 'SEC-001', file: 'x', line: 2, endLine: 3, origin: 'ai', severity: 'blocker', suggestion: 'fix' }
    expect(dedupe([a, b])).toEqual([b])
  })

  it('runs checks and the AI, and summarises', async () => {
    const calls = []
    const complete = async (req) => {
      calls.push(req.schemaName)
      if (req.schemaName === 'code_review') {
        expect(req.messages[0].content).toContain('### File: srv/cat-service.js')
        expect(req.messages[0].content).not.toContain('AIzaSyD0123456789abcdef') // masked before sending
        return { text: JSON.stringify({ findings: [{ ruleCode: 'CAP-003', file: 'srv/cat-service.js', line: 5, endLine: 5, severity: 'minor', category: 'maintainability', title: 'console.log in a handler', explanation: 'Use cds.log', suggestion: "  LOG.info('hi')", confidence: 'high' }] }), usage: { inputTokens: 10, outputTokens: 5 } }
      }
      return { text: JSON.stringify({ text: 'One blocker to fix.', strengths: ['Small change'], focus: ['Secrets'] }), usage: {} }
    }
    const progress = []
    const out = await runReview({ change: { title: 'Add', files: [file, { path: 'package-lock.json', patch: PATCH }] }, rules, complete, onProgress: (p) => progress.push(p.progress) })
    expect(out.findings.map((f) => `${f.ruleCode}:${f.origin}`).sort()).toEqual(['CAP-003:ai', 'SEC-001:check'])
    expect(out.counts).toMatchObject({ blocker: 1, minor: 1, total: 2 })
    expect(out.gate).toBe('fail')
    expect(out.summary.text).toBe('One blocker to fix.')
    expect(out.skipped).toEqual([{ path: 'package-lock.json', reason: 'skip pattern' }])
    expect(calls).toEqual(['code_review', 'review_summary'])
    expect(out.usage.calls).toBe(2)
    expect(progress.at(-1)).toBeGreaterThan(90)
    expect(out.findings.every((f) => /^[0-9a-f]{32}$/.test(f.fingerprint))).toBe(true)
  })

  it('works without AI (pattern checks only)', async () => {
    const out = await runReview({ change: { title: 'x', files: [file] }, rules, complete: null })
    expect(out.findings.map((f) => f.ruleCode)).toEqual(['SEC-001'])
    expect(out.summary.text).toMatch(/1 finding/)
  })

  it('splits many files into small AI calls', () => {
    const files = Array.from({ length: 14 }, (_, i) => ({ path: `f${i}.js`, patch: PATCH }))
    expect(chunkFiles(files).map((c) => c.length)).toEqual([6, 6, 2])
    expect(gateOf({ blocker: 0, major: 3 }, { blocker: 0, major: 3 })).toBe('pass')
    expect(gateOf({ blocker: 1, major: 0 }, { blocker: 0, major: 3 })).toBe('fail')
  })
})

describe('token encryption', () => {
  it('round-trips and detects tampering', () => {
    const key = createHash('sha256').update('k').digest()
    const enc = encrypt('ghp_secret', key)
    expect(enc).not.toContain('ghp_secret')
    expect(decrypt(enc, key)).toBe('ghp_secret')
    expect(() => decrypt(enc, createHash('sha256').update('other').digest())).toThrow(/REVIEW_SECRET_KEY/)
  })
})

describe('PDF report', () => {
  it('writes a valid PDF with the review content', () => {
    const review = { code: 'RV-001', title: 'Add discount – “quoted”', kind: 'pr', ref: '12', status: 'done', gate: 'fail', files: 1, skipped: 0, additions: 3, deletions: 1, rulesUsed: 2, provider: 'gemini', model: 'gemini-x', countsObj: { blocker: 1, major: 0, minor: 0, info: 0, total: 1 }, summaryObj: { text: 'Fix the secret.', strengths: ['Small'], focus: ['Secrets'] } }
    const findings = Array.from({ length: 30 }, (_, i) => ({ seq: i + 1, ruleCode: 'SEC-001', ruleTitle: 'No credentials', category: 'security', severity: 'blocker', file: 'srv/a.js', line: 2 + i, endLine: 2 + i, title: `Hard-coded key ${i}`, explanation: 'Read it from the environment. '.repeat(5), snippet: "const apiKey = 'x'", suggestion: 'const apiKey = process.env.API_KEY', state: 'open', origin: 'ai', confidence: 'high' }))
    const pdf = reviewPdf({ review, findings, rules: [{ code: 'SEC-001', title: 'No credentials', severity: 'blocker', source: 'Pack' }], connection: { provider: 'github', owner: 'acme', repo: 'shop', url: 'u' }, project: { name: 'Shop' } })
    const text = pdf.toString('latin1')
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
    const pages = Number(/\/Count (\d+)/.exec(text)[1])
    expect(pages).toBeGreaterThan(2)
    // the xref offsets point at the objects
    const start = Number(/startxref\n(\d+)/.exec(text)[1])
    expect(text.slice(start, start + 4)).toBe('xref')
    const offsets = [...text.slice(start).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]))
    offsets.forEach((o, i) => expect(text.slice(o, o + String(i + 1).length + 6)).toBe(`${i + 1} 0 obj`))
    // page content holds the words
    const streams = [...text.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => Buffer.from(unzlibSync(Buffer.from(m[1], 'latin1'))).toString('latin1')).join('\n')
    expect(streams).toContain('Code review RV-001')
    expect(streams).toContain('CHANGES NEEDED')
    expect(streams).toContain('Hard-coded key 29')
    expect(streams).toContain(winAnsi('Add discount – “quoted”'))
    expect(reviewMarkdown({ review, findings: findings.slice(0, 1), project: { name: 'Shop' } })).toContain('### 1. [Blocker] Hard-coded key 0')
  })

  it('wraps long lines and long words', () => {
    expect(wrap('a '.repeat(200), 'F1', 10, 100).length).toBeGreaterThan(5)
    expect(wrap('x'.repeat(500), 'F4', 8, 100).every((l) => l.length <= 21)).toBe(true)
    const doc = new PdfDoc()
    doc.addPage()
    doc.text('Hello (world) \\', 10, 10)
    expect(doc.toBuffer().length).toBeGreaterThan(300)
  })
})
