// The review as a document: a PDF to download or attach to a ticket, and the same content as Markdown.
import { PdfDoc, A4, wrap, textWidth, winAnsi } from './pdf.js'
import { SEVERITIES, CATEGORIES, KINDS, severityRank } from './meta.js'

const C = {
  ink: '#1d2733',
  soft: '#556b82',
  faint: '#8396a8',
  line: '#e1e6eb',
  brand: '#0a3d91',
  brand2: '#1b6ef3',
  panel: '#f5f7fa',
  code: '#f3f5f8',
  fix: '#ecf8f0',
  fixLine: '#2e9e5b',
  pass: '#1e8e4f',
  fail: '#c62f2f',
}
const SEV_COLOR = { blocker: '#c62f2f', major: '#e07b00', minor: '#2a6fdb', info: '#6b7b8c' }
const label = (list, id) => list.find((x) => x.id === id)?.label ?? id

const M = 48 // margin
const W = A4.width - 2 * M
const BOTTOM = A4.height - 56

function fmtDate(v) {
  if (!v) return ''
  const d = new Date(v)
  return isNaN(d) ? String(v) : d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
}

/** Keeps a cursor and starts a new page when the next block does not fit. */
class Flow {
  constructor(doc, header) {
    this.doc = doc
    this.header = header
    this.y = 0
  }
  page() {
    this.doc.addPage()
    if (this.doc.pages.length > 1) {
      this.doc.text(this.header, M, 26, { size: 8, color: C.faint })
      this.doc.line(M, 40, A4.width - M, 40, { color: C.line })
      this.y = 54
    }
  }
  need(h) {
    if (this.y + h > BOTTOM) this.page()
  }
  para(text, { font = 'F1', size = 9.5, color = C.ink, indent = 0, gap = 4, lead = 1.4 } = {}) {
    const lines = wrap(text, font, size, W - indent)
    for (const l of lines) {
      this.need(size * lead)
      this.doc.text(l, M + indent, this.y, { font, size, color })
      this.y += size * lead
    }
    this.y += gap
  }
  /** A box of code; long blocks continue on the next page. */
  code(text, { fill = C.code, bar = null, title = null, indent = 0 } = {}) {
    const size = 8
    const lead = 11
    const lines = wrap(text, 'F4', size, W - indent - 20).slice(0, 80)
    let i = 0
    if (title) {
      this.need(14 + lead * Math.min(lines.length, 3))
      this.doc.text(title, M + indent, this.y, { font: 'F2', size: 7.5, color: bar ?? C.soft })
      this.y += 12
    }
    while (i < lines.length) {
      this.need(lead + 10)
      const room = Math.max(1, Math.floor((BOTTOM - this.y - 10) / lead))
      const part = lines.slice(i, i + room)
      const h = part.length * lead + 10
      this.doc.rect(M + indent, this.y, W - indent, h, { fill, radius: 3 })
      if (bar) this.doc.rect(M + indent, this.y, 2.5, h, { fill: bar })
      part.forEach((l, k) => this.doc.text(l, M + indent + 10, this.y + 5 + k * lead, { font: 'F4', size, color: C.ink }))
      this.y += h
      i += part.length
    }
    this.y += 8
  }
}

/**
 * @param {{review:object, findings:object[], rules:object[], connection:object|null, project:object|null, includeDismissed?:boolean}} data
 * @returns {Buffer}
 */
export function reviewPdf({ review, findings, rules = [], connection, project, includeDismissed = false }) {
  const doc = new PdfDoc({ title: `${review.code} ${review.title ?? ''}`.trim() })
  const flow = new Flow(doc, `QuickReview  ·  ${review.code}  ·  ${winAnsi(review.title ?? '').slice(0, 80)}`)
  flow.page()
  const shown = findings.filter((f) => includeDismissed || f.state !== 'dismissed').sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)

  // ---- cover band
  doc.rect(0, 0, A4.width, 132, { fill: C.brand })
  doc.rect(0, 128, A4.width, 4, { fill: C.brand2 })
  doc.text('QUICKREVIEW', M, 30, { font: 'F2', size: 8.5, color: '#9fc3ff' })
  doc.text(`Code review ${review.code}`, M, 46, { font: 'F2', size: 22, color: '#ffffff' })
  const titleLines = wrap(review.title || review.ref, 'F1', 11.5, W - 120).slice(0, 2)
  titleLines.forEach((l, i) => doc.text(l, M, 78 + i * 15, { size: 11.5, color: '#dce8ff' }))
  // verdict pill
  const pass = review.gate === 'pass'
  const verdict = review.status !== 'done' ? review.status.toUpperCase() : pass ? 'PASSED' : 'CHANGES NEEDED'
  const vw = textWidth(verdict, 'F2', 9) + 24
  doc.rect(A4.width - M - vw, 34, vw, 22, { fill: review.status !== 'done' ? '#6b7b8c' : pass ? C.pass : C.fail, radius: 11 })
  doc.text(verdict, A4.width - M - vw + 12, 40.5, { font: 'F2', size: 9, color: '#ffffff' })
  flow.y = 152

  // ---- facts grid
  const repo = connection ? `${connection.owner ? connection.owner + '/' : ''}${connection.space ? connection.space + '/' : ''}${connection.repo}` : ''
  const facts = [
    ['Project', project?.name ?? ''],
    ['Repository', repo ? `${repo} (${connection.provider === 'azure' ? 'Azure DevOps' : 'GitHub'})` : ''],
    [label(KINDS, review.kind), review.kind === 'pr' ? `#${review.ref}` : review.ref],
    ['Branch', review.branch ? `${review.branch}${review.baseRef ? ' -> ' + review.baseRef : ''}` : ''],
    ['Author', [review.author, review.authorEmail].filter(Boolean).join('  ·  ')],
    ['Reviewed', `${fmtDate(review.finishedAt ?? review.startedAt)}${review.ranBy ? ' by ' + review.ranBy : ''}`],
    ['Files', `${review.files} reviewed${review.skipped ? `, ${review.skipped} skipped` : ''}  ·  +${review.additions} / -${review.deletions} lines`],
    ['Checked with', `${review.rulesUsed} rules  ·  ${review.provider === 'rules' ? 'pattern checks only (no AI)' : `${review.provider === 'gemini' ? 'Google Gemini' : review.provider === 'sap-ai-core' ? 'SAP Generative AI Hub' : review.provider}${review.model ? ' (' + review.model + ')' : ''}`}`],
  ].filter(([, v]) => v)
  const colW = W / 2
  const rows = Math.ceil(facts.length / 2)
  doc.rect(M, flow.y, W, rows * 30 + 14, { fill: C.panel, radius: 6 })
  facts.forEach(([k, v], i) => {
    const x = M + 14 + (i % 2) * colW
    const y = flow.y + 10 + Math.floor(i / 2) * 30
    doc.text(k.toUpperCase(), x, y, { font: 'F2', size: 6.8, color: C.faint })
    doc.text(wrap(v, 'F1', 9, colW - 28)[0] ?? '', x, y + 10, { size: 9, color: C.ink })
  })
  flow.y += rows * 30 + 30

  // ---- counts
  const counts = review.countsObj ?? { blocker: 0, major: 0, minor: 0, info: 0, total: 0 }
  const boxW = (W - 3 * 10) / 4
  SEVERITIES.forEach((s, i) => {
    const x = M + i * (boxW + 10)
    doc.rect(x, flow.y, boxW, 52, { fill: '#ffffff', stroke: C.line, radius: 6 })
    doc.rect(x, flow.y, 4, 52, { fill: SEV_COLOR[s.id] })
    doc.text(String(counts[s.id] ?? 0), x + 16, flow.y + 9, { font: 'F2', size: 20, color: SEV_COLOR[s.id] })
    doc.text(s.label, x + 16, flow.y + 34, { font: 'F2', size: 8.5, color: C.ink })
  })
  flow.y += 70

  // ---- summary
  const summary = review.summaryObj ?? {}
  if (summary.text) {
    heading(flow, 'Summary')
    flow.para(summary.text, { size: 10, lead: 1.45, gap: 6 })
    const list = (title, items, color) => {
      if (!items?.length) return
      flow.need(30)
      doc.text(title, M, flow.y, { font: 'F2', size: 8.5, color })
      flow.y += 13
      for (const it of items) {
        const lines = wrap(it, 'F1', 9.5, W - 14)
        flow.need(lines.length * 13)
        doc.rect(M + 2, flow.y + 4, 3.5, 3.5, { fill: color, radius: 1.75 })
        lines.forEach((l, k) => doc.text(l, M + 12, flow.y + k * 13, { size: 9.5 }))
        flow.y += lines.length * 13 + 2
      }
      flow.y += 6
    }
    list('DONE WELL', summary.strengths, C.pass)
    list('WORK ON', summary.focus, '#e07b00')
  }

  // ---- findings
  heading(flow, `Findings (${shown.length})`)
  if (!shown.length) flow.para('No findings. The change follows every rule that was checked.', { color: C.soft })
  let file = null
  shown.forEach((f, idx) => {
    if (f.file !== file) {
      file = f.file
      flow.need(40)
      flow.y += 4
      doc.rect(M, flow.y, W, 20, { fill: C.panel, radius: 4 })
      doc.text(wrap(file, 'F4', 8.5, W - 20)[0], M + 10, flow.y + 6, { font: 'F4', size: 8.5, color: C.brand })
      flow.y += 28
    }
    const color = SEV_COLOR[f.severity] ?? C.soft
    flow.need(60)
    const top = flow.y
    // severity chip and title
    const chip = label(SEVERITIES, f.severity).toUpperCase()
    const cw = textWidth(chip, 'F2', 7) + 12
    doc.rect(M + 12, top, cw, 13, { fill: color, radius: 6.5 })
    doc.text(chip, M + 18, top + 3.2, { font: 'F2', size: 7, color: '#ffffff' })
    const titleLines = wrap(`${idx + 1}. ${f.title}`, 'F2', 10.5, W - 24 - cw - 8)
    titleLines.forEach((l, k) => doc.text(l, M + 12 + cw + 8, top + 1 + k * 14, { font: 'F2', size: 10.5 }))
    flow.y = top + Math.max(16, titleLines.length * 14) + 2
    const where = [`${f.ruleCode}${f.ruleTitle && f.ruleCode !== 'GEN' ? ' ' + f.ruleTitle : ''}`, label(CATEGORIES, f.category), `line ${f.line}${f.endLine && f.endLine !== f.line ? '-' + f.endLine : ''}`, f.origin === 'check' ? 'pattern check' : f.confidence ? `${f.confidence} confidence` : '', f.state !== 'open' ? (f.state === 'accepted' ? 'will fix' : 'dismissed') : '']
      .filter(Boolean)
      .join('   ·   ')
    flow.para(where, { size: 8, color: C.soft, indent: 12, gap: 3 })
    if (f.explanation) flow.para(f.explanation, { size: 9.5, indent: 12, gap: 5 })
    if (f.snippet) flow.code(f.snippet, { indent: 12, title: 'CODE' })
    if (f.suggestion) flow.code(f.suggestion, { fill: C.fix, bar: C.fixLine, indent: 12, title: 'SUGGESTED FIX' })
    if (f.note) flow.para(`Note: ${f.note}`, { font: 'F3', size: 8.5, color: C.soft, indent: 12 })
    doc.rect(M, top, 3, Math.max(14, flow.y - top - 8), { fill: color })
    flow.y += 6
  })

  // ---- rules that were broken
  const used = [...new Set(shown.map((f) => f.ruleCode))]
  const ruleRows = rules.filter((r) => used.includes(r.code)).sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || a.code.localeCompare(b.code))
  if (ruleRows.length) {
    heading(flow, 'Guidelines referenced')
    for (const r of ruleRows) {
      flow.need(30)
      doc.text(r.code, M, flow.y, { font: 'F2', size: 9, color: SEV_COLOR[r.severity] ?? C.ink })
      const lines = wrap(r.title, 'F2', 9, W - 70)
      lines.forEach((l, k) => doc.text(l, M + 64, flow.y + k * 12, { font: 'F2', size: 9 }))
      flow.y += lines.length * 12
      if (r.source) flow.para(r.source, { size: 8, color: C.faint, indent: 64, gap: 0 })
      flow.y += 6
    }
  }

  // ---- what was not reviewed
  const diff = review.diffObj ?? {}
  if (diff.skipped?.length) {
    heading(flow, 'Not reviewed')
    flow.para(diff.skipped.slice(0, 60).map((s) => `${s.path}  (${s.reason})`).join('\n'), { font: 'F4', size: 7.5, color: C.soft })
  }

  // ---- footers
  const total = doc.pages.length
  doc.pages.forEach((ops, i) => {
    doc.cur = ops
    doc.line(M, A4.height - 36, A4.width - M, A4.height - 36, { color: C.line })
    doc.text(`Generated by QuickReview  ·  ${fmtDate(new Date())}`, M, A4.height - 30, { size: 7.5, color: C.faint })
    const p = `Page ${i + 1} of ${total}`
    doc.text(p, A4.width - M - textWidth(p, 'F1', 7.5), A4.height - 30, { size: 7.5, color: C.faint })
  })
  return doc.toBuffer()
}

function heading(flow, text) {
  flow.need(48)
  flow.y += 10
  flow.doc.text(text, M, flow.y, { font: 'F2', size: 13, color: C.ink })
  flow.y += 19
  flow.doc.rect(M, flow.y, 28, 2.5, { fill: C.brand2 })
  flow.y += 12
}

/** The same report as Markdown (for a wiki page or a pull request comment). */
export function reviewMarkdown({ review, findings, connection, project, includeDismissed = false }) {
  const shown = findings.filter((f) => includeDismissed || f.state !== 'dismissed')
  const counts = review.countsObj ?? {}
  const summary = review.summaryObj ?? {}
  const out = [
    `# Code review ${review.code}: ${review.title ?? review.ref}`,
    '',
    `**${review.gate === 'pass' ? 'Passed' : 'Changes needed'}**  ·  ${SEVERITIES.map((s) => `${counts[s.id] ?? 0} ${s.label.toLowerCase()}`).join(' · ')}`,
    '',
    `- Project: ${project?.name ?? ''}`,
    connection ? `- Repository: ${connection.url}` : null,
    `- ${label(KINDS, review.kind)}: ${review.kind === 'pr' ? '#' + review.ref : review.ref}${review.url ? ` (${review.url})` : ''}`,
    review.author ? `- Author: ${review.author}` : null,
    `- Reviewed: ${fmtDate(review.finishedAt ?? review.startedAt)}`,
    '',
  ].filter((l) => l !== null)
  if (summary.text) out.push('## Summary', '', summary.text, '')
  if (summary.strengths?.length) out.push('**Done well**', '', ...summary.strengths.map((s) => `- ${s}`), '')
  if (summary.focus?.length) out.push('**Work on**', '', ...summary.focus.map((s) => `- ${s}`), '')
  out.push(`## Findings (${shown.length})`, '')
  shown.forEach((f, i) => {
    out.push(`### ${i + 1}. [${label(SEVERITIES, f.severity)}] ${f.title}`, '', `\`${f.file}\` line ${f.line}${f.endLine !== f.line ? '-' + f.endLine : ''} · ${f.ruleCode}${f.ruleTitle && f.ruleCode !== 'GEN' ? ' ' + f.ruleTitle : ''}`, '')
    if (f.explanation) out.push(f.explanation, '')
    if (f.snippet) out.push('```', f.snippet, '```', '')
    if (f.suggestion) out.push('Suggested fix:', '', '```', f.suggestion, '```', '')
  })
  return out.join('\n')
}
