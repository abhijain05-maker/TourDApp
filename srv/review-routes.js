// Downloads of QuickReview (plain GET routes, so a link in the page is enough):
//   /quickreview/review/<id>/report.pdf[?all=1]    the review as a PDF (dismissed findings only with all=1)
//   /quickreview/review/<id>/report.md[?all=1]     the same as Markdown
import cds from '@sap/cds'
import { reviewPdf, reviewMarkdown } from './lib/review/report.js'
import { slugOf } from './lib/export/bundle.js'
import { protect, through } from './lib/protect.js'

const { SELECT } = cds.ql
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const REPORT = new RegExp(`^/review/(${UUID})/report\\.(pdf|md)$`, 'i')
const NO_STORE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
const parse = (t, f) => {
  try {
    return t ? JSON.parse(t) : f
  } catch {
    return f
  }
}

async function report(req, res, id, type) {
  const { Reviews, Findings, Rules, Connections } = cds.entities('review')
  const { Projects } = cds.entities('tourd')
  const review = await SELECT.one.from(Reviews).where({ ID: id })
  if (!review) return res.status(404).set(NO_STORE).json({ error: 'Unknown review' })
  const [findings, rules, connection, project] = await Promise.all([
    SELECT.from(Findings).where({ review_ID: id }).orderBy('seq'),
    SELECT.from(Rules).columns('code', 'title', 'severity', 'source', 'project_ID').where`project_ID = ${review.project_ID} or project_ID is null`,
    SELECT.one.from(Connections).columns('provider', 'url', 'owner', 'space', 'repo').where({ project_ID: review.project_ID }),
    SELECT.one.from(Projects).columns('name').where({ ID: review.project_ID }),
  ])
  const data = {
    review: { ...review, countsObj: parse(review.counts, null), summaryObj: parse(review.summary, null), diffObj: parse(review.diff, null) },
    findings,
    rules,
    connection,
    project,
    includeDismissed: req.query.all === '1',
  }
  const name = `${slugOf(project?.name ?? 'project')}-${review.code.toLowerCase()}-code-review.${type}`
  const body = type === 'pdf' ? reviewPdf(data) : reviewMarkdown(data)
  res
    .status(200)
    .set({ ...NO_STORE, 'Content-Type': type === 'pdf' ? 'application/pdf' : 'text/markdown; charset=utf-8', 'Content-Disposition': `${req.query.inline === '1' ? 'inline' : 'attachment'}; filename="${name}"` })
    .send(body)
}

export function registerReviewRoutes(app) {
  const viewer = protect('Viewer')
  app.get(
    /^\/quickreview\/review\/[^/]+\/report\.(pdf|md)$/i,
    (req, res, next) => through(viewer, req, res, next),
    async (req, res, next) => {
      const m = REPORT.exec(req.path.replace(/^\/quickreview/, ''))
      if (!m) return res.status(404).set(NO_STORE).json({ error: 'Unknown review' })
      try {
        await report(req, res, m[1], m[2].toLowerCase())
      } catch (e) {
        next(e)
      }
    },
  )
}
