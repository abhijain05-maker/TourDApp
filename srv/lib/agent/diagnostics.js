// QuickDev Agent: what it can see when something goes wrong, without SQL, log files or a shell.
//
// - Server errors: every failed request of a QuickDev service (status >= 400) is kept in memory (the newest 300, gone
//   after a restart) with its time, service, action, status, project and user, the message masked of secrets.
//   Failed background work (a file sync, a review, a tour generation) is stored on its own rows already; the
//   diagnose_project tool reads it there.
// - Browser errors: the page keeps its own JavaScript errors and failed requests (app/quickdev/diag.js) and sends the
//   newest with a question to the agent; pageErrorsOf() checks and trims what arrives.
//
// What a user sees through the agent: the errors of a project they open, or their own; never request bodies, headers
// or cookies (they are not kept).
import cds from '@sap/cds'
import { maskSecrets } from '../llm/redact.js'

const MAX_SERVER = 300
const MAX_PAGE = 20
const ERRORS = (globalThis[Symbol.for('quickdev.errors')] ??= [])
const TX_EVENTS = new Set(['BEGIN', 'COMMIT', 'ROLLBACK'])

const clip = (s, n) => {
  const t = maskSecrets(String(s ?? '').replace(/\s+/g, ' ').trim())
  return t.length > n ? t.slice(0, n) + '…' : t
}
/** An address without its query (it can hold keys) and without the host. */
export const pathOf = (url) => {
  const s = String(url ?? '')
  try {
    const u = new URL(s, 'http://x')
    return clip(u.origin === 'http://x' ? u.pathname : u.origin + u.pathname, 200)
  } catch {
    return clip(s.split('?')[0], 200)
  }
}

/** The project a request is about, as far as its data says. */
function projectOfRequest(req) {
  const d = req?.data ?? {}
  const v = d.projectID ?? d.project_ID ?? d.projectId ?? (req?.target?.name?.endsWith('.Projects') ? d.ID : null)
  if (typeof v === 'string' && v) return v
  const p = req?.params?.[0]
  if (req?.target?.name?.endsWith('.Projects') && p) return typeof p === 'object' ? (p.ID ?? null) : String(p)
  return null
}

export function recordError(e) {
  ERRORS.push({
    at: new Date().toISOString(),
    source: e.source ?? 'request',
    service: String(e.service ?? ''),
    event: String(e.event ?? ''),
    status: Number(e.status) || 500,
    message: clip(e.message, 500),
    projectID: e.projectID ?? null,
    user: e.user ?? null,
  })
  while (ERRORS.length > MAX_SERVER) ERRORS.shift()
}

/** The failed requests of a service go into the list (the error itself is not changed). */
export function watchService(srv) {
  if (!srv || typeof srv.on !== 'function' || srv.__qdWatched) return
  srv.__qdWatched = true
  // the error handler gets the context of the HTTP request, not the request of the service: remember the latter on it
  // (the first one of the HTTP request: the action the user started; transaction events do not count)
  srv.before('*', (req) => {
    const ctx = cds.context
    if (ctx && ctx !== req && !ctx.__qdLast && !TX_EVENTS.has(req.event)) ctx.__qdLast = req
  })
  srv.on('error', (err, ctx) => {
    const req = ctx?.__qdLast ?? ctx
    const status = Number(err?.status ?? err?.statusCode ?? err?.code) || 500
    if (status < 400) return
    // the browser asks the agent's background turn for its state every second; a finished turn is gone: no error
    if (req?.event === 'agentStatus' && status === 404) return
    recordError({
      service: srv.name,
      event: req?.event ?? '',
      status,
      message: err?.message,
      projectID: projectOfRequest(req),
      user: req?.user?.id ?? null,
    })
  })
}

/** Registers the watch on every service once they are served. */
export function registerErrorWatch() {
  cds.on('served', (services) => {
    for (const srv of Object.values(services ?? {})) watchService(srv)
  })
}

/**
 * The newest server errors a user may see: of one project, or (without a project) their own.
 * `minutes` limits how far back (default a day).
 */
export function recentErrors({ projectID = null, user = null, minutes = 24 * 60, limit = 20 } = {}) {
  const since = Date.now() - minutes * 60_000
  return ERRORS.filter((e) => Date.parse(e.at) >= since && (projectID ? e.projectID === projectID : user ? e.user === user : true))
    .slice(-limit)
    .reverse()
    .map(({ user: _u, ...e }) => e)
}

export function errorCounts({ minutes = 24 * 60 } = {}) {
  const since = Date.now() - minutes * 60_000
  const recent = ERRORS.filter((e) => Date.parse(e.at) >= since)
  return { total: recent.length, server: recent.filter((e) => e.status >= 500).length, client: recent.filter((e) => e.status < 500).length }
}

export const clearErrors = () => void ERRORS.splice(0)

const PAGE_KINDS = new Set(['error', 'promise', 'request', 'resource', 'log'])

/** What the browser sent about the page's own errors: checked, trimmed and masked; [] when none. */
export function pageErrorsOf(list) {
  if (!Array.isArray(list)) return []
  return list
    .slice(-MAX_PAGE)
    .filter((e) => e && typeof e === 'object')
    .map((e) => ({
      at: typeof e.at === 'string' ? e.at.slice(0, 30) : '',
      kind: PAGE_KINDS.has(e.kind) ? e.kind : 'error',
      message: clip(e.message, 300),
      ...(e.url ? { url: pathOf(e.url) } : {}),
      ...(e.method ? { method: String(e.method).toUpperCase().slice(0, 8) } : {}),
      ...(Number.isFinite(Number(e.status)) && e.status !== '' && e.status != null ? { status: Number(e.status) } : {}),
      ...(e.page ? { page: clip(e.page, 120) } : {}),
    }))
    .filter((e) => e.message || e.url)
}
