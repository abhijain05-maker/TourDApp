// QuickDev Agent: the handlers of the agent actions of QuickDevService.
//
//   agent         input { text, history, context, expect }
//                   with AI    → { job }: the turn runs in the background, the browser polls agentStatus
//                   without AI → the turn: { reply, options, pending, ui, steps, history, expect }
//   agentStatus   job → { status: running | done | failed | stopped, steps, thinking, result, error }
//   agentStop     job → stops it
//   agentConfirm  input { call: { tool, args }, history, context } → { reply, options, ui, refresh, history }
//
// With an AI provider in .env (gemini or sap-ai-core) the model plans the turn (loop.js); without one, or when the
// provider fails, the rules (rules.js) answer the common requests. Both use the same tools (tools.js).
//
// Why a job: the model may take a minute. A request would hold its database transaction (and with SQLite the one
// connection) all that time; the job holds none while it waits, each tool call has a short transaction of its own.
import cds from '@sap/cds'
import { getProvider } from '../llm/provider.js'
import { createTools } from './tools.js'
import { runTurn } from './loop.js'
import { rulesTurn } from './rules.js'
import { pageErrorsOf } from './diagnostics.js'
import { attachmentsOf, attachmentText, pageTextOf } from './page.js'

const LOG = cds.log('agent')
const json = (v) => JSON.stringify(v)
const parse = (s) => {
  try {
    return s ? JSON.parse(s) : {}
  } catch {
    return {}
  }
}
const clipHistory = (h) => (Array.isArray(h) ? h.filter((m) => m && typeof m.content === 'string').slice(-30) : [])
// page: what the user sees on the open page; attachments: what the user added with "Ask AI" (page.js)
// pageErrors: the newest JavaScript errors and failed requests of the user's page (app/quickdev/diag.js), checked here
const contextOf = (c) => ({ projectID: typeof c?.projectID === 'string' ? c.projectID : null, area: String(c?.area ?? ''), section: String(c?.section ?? ''), pageErrors: pageErrorsOf(c?.pageErrors), page: pageTextOf(c?.page), attachments: attachmentsOf(c?.attachments) })

// turns in the background, by job ID; kept a while after they end so the browser can fetch the answer
const JOBS = (globalThis[Symbol.for('quickdev.agent.jobs')] ??= new Map())
const KEEP_MS = 10 * 60_000
const sweep = () => {
  const now = Date.now()
  for (const [id, j] of JOBS) if (now - j.started > KEEP_MS) JOBS.delete(id)
}

/** What the user may want after a change, as options to click (they read well for the AI and the rules alike). */
function followUps(tool, r) {
  const name = r?.project ?? r?.name ?? ''
  switch (tool) {
    case 'create_project':
      return r.repo ? [`Status of ${r.name}`, `Review latest PR of ${r.name}`, 'Open the recorder'] : [`Connect repository of ${r.name}`, `Status of ${r.name}`]
    case 'connect_public_repository':
    case 'pull_files':
      return [`Status of ${name}`, `Scan readiness of ${name}`]
    case 'add_rule_pack':
    case 'copy_rules':
      return name ? [`Review latest PR of ${name}`] : []
    case 'update_cutover_task':
      return name ? [`Show the cutover tasks of ${name}`] : []
    case 'create_branch':
      return [`Push the changes of ${name}`]
    case 'scan_readiness':
      return [`Open checklist of ${name}`, `Create cutover plan for ${name}`]
    case 'create_cutover_plan':
    case 'create_test_run':
    case 'start_review':
    case 'generate_tour':
      return name ? [`Status of ${name}`] : []
    default:
      return []
  }
}

export function registerAgent(srv, { ask, aiInfo }) {
  /** One turn with AI, in the background, as the user who asked. */
  async function runJob(job, user, { text, history, context, expect, ai }) {
    const inTx = (fn) => cds.tx({ user: user.user, tenant: user.tenant, locale: user.locale }, () => fn())
    const tools = createTools({ ask, providerId: ai.id, inTx, pageErrors: context.pageErrors, userId: user.user?.id ?? null })
    const meta = { id: ai.id, label: ai.label, ai: ai.ai }
    const end = (status, result) => Object.assign(job, { status, result, ended: Date.now() })
    try {
      const provider = getProvider(ai.id)
      const turn = await runTurn({
        complete: (r) => provider.complete(r),
        model: provider.defaultModel() || null,
        tools,
        history: [...history, { role: 'user', content: text + attachmentText(context.attachments) }],
        context,
        providerLabel: `${ai.label}${ai.model ? ' ' + ai.model : ''}`,
        signal: job.controller.signal,
        onStep: (s) => (s.tool ? job.steps.push({ tool: s.tool, args: s.args }) : (job.thinking = s.thinking)),
      })
      if (job.status === 'stopped') return
      end('done', { ...turn, expect: null, ai: meta })
    } catch (e) {
      if (job.status === 'stopped') return
      LOG.warn('the AI turn failed, answering with the rules:', e.message)
      try {
        const turn = await rulesTurn({ tools, text, context, expect })
        end('done', {
          ...turn,
          reply: `*${ai.label} did not answer (${e.message}). Without AI:*\n\n${turn.reply}`,
          options: turn.options?.length || text.length > 80 ? turn.options ?? [] : [text], // ask the AI again
          blocks: turn.blocks ?? [],
          history: [...history, { role: 'user', content: text + attachmentText(context.attachments) }, { role: 'assistant', content: json({ reply: turn.reply, options: [], calls: [] }) }],
          ai: meta,
        })
      } catch (e2) {
        Object.assign(job, { status: 'failed', error: e2.message, ended: Date.now() })
      }
    }
  }

  srv.on('agent', async (req) => {
    const input = parse(req.data.input)
    const text = String(input.text ?? '').trim().slice(0, 4000)
    if (!text) return req.reject(400, 'Ask me something')
    const context = contextOf(input.context)
    const ai = aiInfo()
    const history = clipHistory(input.history)
    const meta = { id: ai.id, label: ai.label, ai: ai.ai }

    if (ai.ai) {
      sweep()
      const job = { id: cds.utils.uuid(), user: req.user?.id ?? 'anonymous', status: 'running', steps: [], thinking: 0, started: Date.now(), controller: new AbortController() }
      JOBS.set(job.id, job)
      const user = { user: req.user, tenant: req.tenant, locale: req.locale }
      // after this request has ended (and given its transaction back)
      req.on('succeeded', () => setImmediate(() => runJob(job, user, { text, history, context, expect: input.expect, ai })))
      return json({ job: job.id, ai: meta })
    }
    const tools = createTools({ ask, providerId: ai.id, pageErrors: context.pageErrors, userId: req.user?.id ?? null })
    const turn = await rulesTurn({ tools, text, context, expect: input.expect })
    return json({ ...turn, history: [], ai: meta })
  })

  const jobOf = (req, id) => {
    const job = JOBS.get(String(id ?? ''))
    if (!job || job.user !== (req.user?.id ?? 'anonymous')) return req.reject(404, 'This conversation step is gone. Ask again.')
    return job
  }

  srv.on('agentStatus', (req) => {
    const job = jobOf(req, req.data.job)
    return json({ status: job.status, steps: job.steps, thinking: job.thinking, seconds: Math.round(((job.ended ?? Date.now()) - job.started) / 1000), result: job.result ?? null, error: job.error ?? null })
  })

  srv.on('agentStop', (req) => {
    const job = jobOf(req, req.data.job)
    if (job.status === 'running') {
      job.status = 'stopped'
      job.ended = Date.now()
      job.controller.abort()
    }
    return true
  })

  srv.on('agentConfirm', async (req) => {
    const input = parse(req.data.input)
    const call = input.call ?? {}
    const ai = aiInfo()
    const tools = createTools({ ask, providerId: ai.id })
    const tool = tools.get(call.tool)
    if (!tool || tool.kind !== 'write') return req.reject(400, 'Nothing to confirm')
    const history = clipHistory(input.history)
    try {
      const args = tools.check(tool, call.args)
      const result = await tool.run(args)
      const done = tool.done(result)
      history.push({ role: 'user', content: `[the user confirmed ${tool.name}; result] ${json(result)}` })
      history.push({ role: 'assistant', content: json({ reply: done.text, options: [], calls: [] }) })
      return json({ reply: done.text, options: followUps(tool.name, result), ui: done.ui ?? [], refresh: true, history })
    } catch (e) {
      history.push({ role: 'user', content: `[the user confirmed ${tool.name}; it failed] ${e.message}` })
      return json({ reply: `That did not work: ${e.message}`, options: [], ui: [], refresh: false, history, failed: true })
    }
  })
}
