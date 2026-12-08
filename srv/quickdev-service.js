// QuickDev: the home page and the project dashboard of the one product, and the QuickDev Agent.
// Reads what the area services know (TourService, QTestService, ReviewService) and puts it together.
import cds from '@sap/cds'
import { registerAuthz } from './lib/service/authz.js'
import { listProviders, defaultProviderId } from './lib/llm/provider.js'
import { summarize } from './lib/service/readiness.js'
import { countsBy, readinessOf, homeProject, specOf, activityOf, skippedOf, SKIPPABLE } from './lib/quickdev/summary.js'
import { registerAgent } from './lib/agent/service.js'

const json = (v) => JSON.stringify(v)
const parse = (s, fallback) => {
  try {
    return s ? JSON.parse(s) : fallback
  } catch {
    return fallback
  }
}

/** The provider of .env as the header shows it: { id, label, model, ai }. */
export function aiInfo(env = process.env) {
  const id = defaultProviderId(env)
  const p = listProviders().find((x) => x.id === id)
  const labels = { gemini: 'Google Gemini', 'sap-ai-core': 'SAP AI Core', rules: 'No AI' }
  return {
    id,
    label: labels[id] ?? p?.label ?? id,
    model: p?.model ?? '',
    ai: id !== 'rules',
    wanted: env.TOURD_LLM_PROVIDER || '',
    // set in .env but not usable (no key): the header says so
    problem: env.TOURD_LLM_PROVIDER && env.TOURD_LLM_PROVIDER !== id ? `${env.TOURD_LLM_PROVIDER} is set in .env but not configured` : '',
  }
}

export default class QuickDevService extends cds.ApplicationService {
  init() {
    const T = cds.entities('tourd')
    const Q = cds.entities('qtest')
    const R = cds.entities('review')
    registerAuthz(this)

    // Asks an area service in the same transaction and as the same user: a second transaction would wait forever for
    // the one SQLite connection of the local pool. The area service checks the user's role itself.
    const ask = async (service, event, data = {}) => {
      const srv = await cds.connect.to(service)
      return srv.send(event, data)
    }
    const askJson = async (service, event, data, fallback = null) => {
      try {
        return parse(await ask(service, event, data), fallback)
      } catch (e) {
        cds.log('quickdev').warn(`${service}.${event} failed:`, e.message)
        return fallback
      }
    }
    const grouped = (entity, where) => {
      const q = SELECT.from(entity).columns('project_ID', 'count(*) as n').groupBy('project_ID')
      return where ? q.where(where) : q
    }

    // versions of the technical specifications that belong to a project (without their text)
    const specRows = async (where) => {
      const { GenerationRequests, GeneratedSpecs } = cds.entities('techgen')
      const requests = await SELECT.from(GenerationRequests).columns('ID', 'project_ID', 'title').where(where)
      if (!requests.length) return []
      const byId = new Map(requests.map((q) => [q.ID, q]))
      const versions = await SELECT.from(GeneratedSpecs).columns('ID', 'request_ID', 'version', 'status', 'isLatest', 'modifiedAt', 'modifiedBy').where({ request_ID: { in: [...byId.keys()] } })
      return versions.map((v) => ({ ...v, title: byId.get(v.request_ID).title, project_ID: byId.get(v.request_ID).project_ID }))
    }

    this.on('ai', () => json(aiInfo()))

    this.on('home', async () => {
      const [projects, recordings, tours, help, plans, files, items, cutover, testing, review, specs] = await Promise.all([
        SELECT.from(T.Projects).columns('ID', 'name', 'description', 'appId', 'skipSteps', 'createdAt', 'modifiedAt').orderBy('modifiedAt desc'),
        grouped(T.Recordings),
        grouped(T.Tours),
        grouped(T.HelpSets),
        grouped(T.TestPlans),
        grouped(T.Sources, { deleted: false }),
        SELECT.from(T.ReadinessItems).columns('project_ID', 'status'),
        SELECT.from(T.CutoverPlans).columns('ID', 'project_ID', 'name', 'status', 'type', 'plannedStart', 'modifiedAt'),
        askJson('QTestService', 'overview', {}, []),
        askJson('ReviewService', 'overview', {}, { projects: [] }),
        specRows({ project_ID: { '!=': null } }),
      ])
      const [Rc, Tc, Hc, Pc, Fc] = [recordings, tours, help, plans, files].map(countsBy)
      const testingBy = new Map((testing ?? []).map((t) => [t.ID, t]))
      const reviewBy = new Map((review?.projects ?? []).map((r) => [r.ID, r]))
      const rows = projects.map((p) =>
        homeProject(p, {
          spec: specOf(specs.filter((v) => v.project_ID === p.ID)),
          design: { files: Fc.get(p.ID) ?? 0, recordings: Rc.get(p.ID) ?? 0, tours: Tc.get(p.ID) ?? 0, help: Hc.get(p.ID) ?? 0, scripts: Pc.get(p.ID) ?? 0 },
          testing: testingBy.get(p.ID),
          review: reviewBy.get(p.ID),
          readiness: readinessOf(items.filter((i) => i.project_ID === p.ID)),
          plans: cutover.filter((c) => c.project_ID === p.ID),
        }),
      )
      return json({
        ai: aiInfo(),
        projects: rows,
        totals: {
          projects: rows.length,
          failing: rows.reduce((n, p) => n + p.testing.failing, 0),
          reviews: rows.reduce((n, p) => n + p.review.reviews, 0),
          blocked: rows.filter((p) => p.health === 'bad').length,
          upcoming: rows.filter((p) => p.golive.next && p.golive.next.plannedStart).length,
        },
      })
    })

    // a step the project does without (no tests, no go-live plan, …): the dashboard and home move past it
    this.on('skipStep', async (req) => {
      const { projectID, step, skip } = req.data
      if (!SKIPPABLE.includes(step)) return req.reject(400, `Only these steps can be skipped: ${SKIPPABLE.join(', ')}`)
      const p = await SELECT.one.from(T.Projects).columns('ID', 'skipSteps').where({ ID: projectID })
      if (!p) return req.reject(404, `Project ${projectID} not found`)
      const set = new Set(skippedOf(p.skipSteps))
      if (skip) set.add(step)
      else set.delete(step)
      const next = SKIPPABLE.filter((k) => set.has(k))
      await UPDATE(T.Projects, projectID).with({ skipSteps: next.join(',') || null })
      return json(next)
    })

    this.on('dashboard', async (req) => {
      const id = req.data.projectID
      const p = await SELECT.one.from(T.Projects).columns('ID', 'name', 'description', 'appId', 'ui5Version', 'skipSteps', 'createdAt', 'modifiedAt', 'createdBy').where({ ID: id })
      if (!p) return req.reject(404, `Project ${id} not found`)
      p.skipSteps = skippedOf(p.skipSteps)
      const recent = (entity, cols, order = 'modifiedAt desc', n = 8) => SELECT.from(entity).columns(cols).where({ project_ID: id }).orderBy(order).limit(n)
      const count = async (entity, where = {}) => (await SELECT.one.from(entity).columns('count(*) as n').where({ project_ID: id, ...where }))?.n ?? 0
      const [files, recCount, tourCount, helpCount, planCount, recordings, tours, help, plans, reviews, runs, cutoverRows, scans, testing, reviewInfo, readinessRows, lastScan, cutover, specs] =
        await Promise.all([
          count(T.Sources, { deleted: false }),
          count(T.Recordings),
          count(T.Tours),
          count(T.HelpSets),
          count(T.TestPlans),
          recent(T.Recordings, ['ID', 'name', 'createdAt', 'createdBy', 'purpose'], 'createdAt desc'),
          recent(T.Tours, ['ID', 'name', 'modifiedAt', 'modifiedBy']),
          recent(T.HelpSets, ['ID', 'name', 'modifiedAt', 'modifiedBy']),
          recent(T.TestPlans, ['ID', 'name', 'modifiedAt', 'modifiedBy']),
          recent(R.Reviews, ['ID', 'code', 'title', 'kind', 'ref', 'status', 'gate', 'counts', 'createdAt', 'finishedAt', 'ranBy'], 'createdAt desc'),
          recent(Q.Runs, ['ID', 'name', 'status', 'createdAt', 'createdBy'], 'createdAt desc'),
          recent(T.CutoverPlans, ['ID', 'name', 'status', 'type', 'plannedStart', 'modifiedAt', 'modifiedBy']),
          recent(T.ReadinessScans, ['ID', 'total', 'createdAt', 'createdBy'], 'createdAt desc', 3),
          askJson('QTestService', 'dashboard', { projectID: id }),
          askJson('ReviewService', 'projectInfo', { projectID: id }),
          SELECT.from(T.ReadinessItems).columns('category', 'status', 'level', 'present').where({ project_ID: id }),
          SELECT.one.from(T.ReadinessScans).columns('createdAt', 'files', 'total', 'stamp').where({ project_ID: id }).orderBy('createdAt desc'),
          askJson('TourService', 'cutoverOverview', { projectID: id }, { plans: [], gate: null }),
          specRows({ project_ID: id }),
        ])
      const reviewRows = reviews.map((r) => ({ ...r, counts: parse(r.counts, null) }))
      return json({
        project: p,
        ai: aiInfo(),
        spec: specOf(specs),
        design: { files, recordings: recCount, tours: tourCount, help: helpCount, scripts: planCount, recent: { recordings, tours, help } },
        testing: testing ?? null,
        scripts: plans,
        review: {
          connection: reviewInfo?.connection ?? null,
          rules: reviewInfo?.rules ?? 0,
          reviews: reviewInfo?.reviews ?? 0,
          running: reviewInfo?.running ?? 0,
          passed: reviewInfo?.passed ?? 0,
          recent: reviewRows,
        },
        golive: {
          readiness: summarize(readinessRows, { lastScan, hasFiles: files > 0 }),
          cutover,
        },
        activity: activityOf({ specs, recordings, tours, help, plans, reviews: reviewRows, runs, cutover: cutoverRows, scans }),
      })
    })

    registerAgent(this, { ask, askJson, aiInfo })
    return super.init()
  }
}
