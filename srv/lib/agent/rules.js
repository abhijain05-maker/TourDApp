// QuickDev Agent without AI (TOURD_LLM_PROVIDER=rules, or the provider failed): it understands the common requests
// with patterns and uses the same tools and confirm cards as the AI loop. A question it asks back is remembered in
// `expect`, which the browser sends with the next message. How-to questions are answered from the QuickDev guide.
import { createViews, projectCard } from './views.js'
import { readableData } from './page.js'

const today = () => new Date().toISOString().slice(0, 10)

const AREA_WORDS = [
  [/\bword templates?\b/, 'spec', 'library'],
  [/\b(spec(ification)?s?|techgen)\b/, 'spec', ''],
  [/\b(record(ing)?s?)\b/, 'design', 'recordings'],
  [/\btours?\b/, 'design', 'tours'],
  [/\bhelp (texts?|topics?)\b|\bin-app help\b/, 'design', 'help'],
  [/\bdesign\b/, 'design', ''],
  [/\brequirements?\b/, 'testing', 'requirements'],
  [/\b(test )?cases?\b/, 'testing', 'cases'],
  [/\bcoverage\b|\bmatrix\b/, 'testing', 'coverage'],
  [/\bruns?\b/, 'testing', 'runs'],
  [/\bautomation\b|\bwdi5\b|\bscripts?\b/, 'testing', 'automation'],
  [/\btest(ing|s)?\b/, 'testing', ''],
  [/\brules?\b|\bguidelines?\b|\bstandards?\b/, 'settings', 'guidelines'],
  [/\breviews?\b/, 'review', 'reviews'],
  [/\bchecklist\b/, 'golive', 'checklist'],
  [/\breadiness\b/, 'golive', 'readiness'],
  [/\brunbook\b/, 'golive', 'runbook'],
  [/\bcutover\b/, 'golive', 'cutover'],
  [/\bgo-?live\b/, 'golive', ''],
  [/\bfiles?\b/, 'files', ''],
  [/\bsettings?\b|\brepositor(y|ies)\b/, 'settings', ''],
  [/\b(overview|dashboard)\b/, 'overview', ''],
  [/\bhome\b/, 'home', ''],
]

const CAPABILITIES = [
  'Where do my projects stand?',
  'Review my latest pull request',
  'Create a project from a Git repository',
  'Pull the files from Git',
  'Scan for go-live readiness',
  'How do I connect a private repository?',
]

/** A Git repository address in the text (GitHub or Azure DevOps). */
export function repoInText(text) {
  const m = String(text ?? '').match(/\b((?:https?:\/\/)?(?:www\.)?(?:github\.com\/[\w.-]+\/[\w.-]+|dev\.azure\.com\/[\w.-]+\/[\w.%-]+\/_git\/[\w.%-]+|[\w-]+\.visualstudio\.com\/[\w.%-]+\/_git\/[\w.%-]+))/i)
  if (!m) return null
  const url = m[1].replace(/[.,;)]+$/, '').replace(/\.git$/, '')
  return { url: /^https?:/i.test(url) ? url : 'https://' + url, name: decodeURIComponent(url.split('/').pop()) }
}

/** A project named in the text (the longest name that appears), else null. */
export function projectInText(text, projects) {
  const low = ` ${String(text).toLowerCase()} `
  return [...projects].sort((a, b) => b.name.length - a.name.length).find((p) => p.name.trim().length > 1 && low.includes(p.name.toLowerCase())) ?? null
}

/** What the user wants, from the words: { intent, ...details }. Pure, so it is easy to test. */
// words of a problem report ("the review failed", "files are not loading", "I get an error")
const TROUBLE = /\b(errors?|failed|fails|fail|not working|doesn'?t work|does not work|don'?t work|isn'?t working|broken|issues? with|problems?|crash(es|ed)?|stuck|hangs?|blank|empty page|not (loading|showing|visible|appearing|coming)|can'?t|cannot|won'?t|troubleshoot|diagnose|debug|went wrong|something wrong)\b/

export function intentOf(text) {
  const t = String(text ?? '').toLowerCase().trim()
  const num = t.match(/(?:#|\bpr\s*|pull request\s*|number\s*)(\d{1,6})\b/)?.[1] ?? (/^\s*#?\d{1,6}\s*$/.test(t) ? t.replace(/\D/g, '') : null)
  const sha = t.match(/\b[0-9a-f]{7,40}\b/)?.[0]
  const quoted = String(text).match(/["“'‘]([^"”'’]{2,80})["”'’]/)?.[1]
  const named = String(text).match(/\b(?:called|named|name it|name)\s+(.+?)\s*$/i)?.[1]
  const repo = repoInText(text)
  if (/^(hi|hello|hey|help|what can you do|\?)\s*[!.?]*$/.test(t)) return { intent: 'help' }
  // troubleshooting: the state of the server, the recent errors, or the checks of a project
  if (/\b(server (health|status|state)|health of the server|is the server (up|running|ok|down))\b/.test(t)) return { intent: 'health' }
  if (/\b(recent|latest|last|show|list|any)\b.*\berrors?\b|^errors?\b/.test(t)) return { intent: 'errors' }
  if (TROUBLE.test(t) && !/^how (is|are)\b/.test(t)) return { intent: 'troubleshoot' }
  if (/^(which|what|show|list)\b.*\btasks?\b.*\b(owner|open|blocked|running|planned|left|next|done)\b/.test(t)) return { intent: 'cutoverTasks' }
  // a question about how QuickDev works: the guide answers it
  if (/^(how|what|why|where|when|which|can i|is there|does|do i|explain)\b/.test(t) && !/^how (is|are)\b/.test(t) && !/\b(stand|status|progress|next|attention|blocked|doing|failing)\b/.test(t)) return { intent: 'docs' }
  if (/\b(create|new|add|start|set up|setup)\b.*\bprojects?\b/.test(t))
    return { intent: 'createProject', name: (quoted || named?.replace(/\s+(from|with)\s+\S+.*$/i, '') || repo?.name || '').replace(/[."]+$/, '').trim(), repo }
  if (/\bpush\b|\bcommit (and|my|the|these|all|it)\b|\b(create|open|raise|make) (a |an )?(pr|pull request)\b/.test(t) && !/\b(review|latest commit)\b/.test(t)) return { intent: 'push', pr: /\b(prs?|pull request|new branch)\b/.test(t) }
  if (/\bgit status\b|\b(not|un)[ -]?(pushed|committed)\b|\bnot in git\b/.test(t)) return { intent: 'gitStatus' }
  if (/\b(switch|change|checkout|check out)\b.*\bbranch\b/.test(t)) return { intent: 'switchBranch', branch: String(text).match(/\bbranch\s+(?:to\s+)?["']?([\w./-]+)/i)?.[1] ?? null }
  if (/\bcutover (tasks?|activit(y|ies))\b/.test(t)) return { intent: 'cutoverTasks' }
  if (/\b(pull|sync|import|refresh|update|fetch|get)\b.*\b(files?|code|sources?|repo|repository|git|branch)\b/.test(t) && !/\bpull requests?\b|\bprs?\b/.test(t)) return { intent: 'pullFiles' }
  if (/\bcopy\b.*\b(rules?|guidelines?|standards?)\b/.test(t)) return { intent: 'copyRules' }
  if (/\b(review|check)\b.*\b(pr|pull request|commit|code|changes?|branch)\b|\breview (my|the|it|latest|last)\b|\breview\b.*#\d/.test(t) || (/\breview\b/.test(t) && num))
    return { intent: 'review', number: num ? Number(num) : null, sha: !num && /\bcommit\b/.test(t) ? sha : null, latest: /\b(latest|last|newest|most recent)\b/.test(t) }
  if (/\b(connect|link)\b.*\b(repo|repository|git|github|azure)\b/.test(t) || (repo && /\b(connect|link|use|add)\b/.test(t))) return { intent: 'connect', repo }
  if (/\bscan\b/.test(t)) return { intent: 'scan' }
  if (/\b(create|new|add|start|plan)\b.*\bcutover\b|\bcutover plan\b/.test(t) && !/\b(status|how|show|open)\b/.test(t)) return { intent: 'cutover', name: quoted || named || '' }
  if (/\b(create|new|start)\b.*\b(test )?run\b/.test(t)) return { intent: 'testRun', name: quoted || named || '' }
  if (/\brule ?pack\b|\b(add|use)\b.*\b(security|cap|ui5|js) (rules|pack)\b/.test(t)) return { intent: 'pack', pack: t.match(/\b(security|cap|ui5|js)\b/)?.[1] ?? null }
  if (/\b(record|recorder|extension)\b/.test(t) && !/\brecordings\b/.test(t)) return { intent: 'recorder' }
  if (/\b(open|go to|goto|show|take me|navigate|jump)\b/.test(t)) {
    const hit = AREA_WORDS.find(([re]) => re.test(t))
    if (hit) return { intent: 'open', area: hit[1], section: hit[2] }
  }
  if (/\b(findings?|issues?|result)\b.*\breview\b|\blatest review\b/.test(t)) return { intent: 'findings' }
  if (/\b(status|where|stand|next|progress|how is|how are|overview|summary|attention|blocked|todo|to do)\b/.test(t)) return { intent: 'status' }
  if (/\bprojects?\b/.test(t)) return { intent: 'projects' }
  if (/\?\s*$/.test(t)) return { intent: 'docs' }
  return { intent: 'unknown' }
}

const pct = (n) => `${n ?? 0}%`

/** The next step of a project (a row of home()), as a sentence and an option to click. */
export function nextOf(p) {
  if (p.stage === 'spec') return { text: 'write the technical specification from the functional one, or skip this step on the dashboard', option: `Open specification of ${p.name}` }
  if (!p.design.files) return p.review.connected ? { text: 'pull the app’s files from Git', option: `Pull the files of ${p.name}` } : { text: 'connect the Git repository (the files come from it)', option: `Connect repository of ${p.name}` }
  if (!p.design.recordings && !p.design.tours) return { text: 'record a flow with the QuickDev Recorder', option: 'Open the recorder' }
  if (!p.testing.cases) return { text: 'write the first test cases', option: `Open test cases of ${p.name}` }
  if (!p.review.connected) return { text: 'connect the Git repository for code review', option: `Connect repository of ${p.name}` }
  if (!p.review.reviews) return { text: 'review the latest pull request', option: `Review latest PR of ${p.name}` }
  if (!p.golive.readiness.total) return { text: 'scan the project for go-live readiness', option: `Scan readiness of ${p.name}` }
  if (p.golive.readiness.broken || p.golive.readiness.open) return { text: `work through the readiness checklist (${p.golive.readiness.open} open, ${p.golive.readiness.broken} broken)`, option: `Open checklist of ${p.name}` }
  if (!p.golive.plans) return { text: 'create a cutover plan', option: `Create cutover plan for ${p.name}` }
  return { text: 'keep the tests green and review new changes', option: `Open overview of ${p.name}` }
}

export function statusText(p) {
  const r = p.review
  const lines = [
    `**${p.name}**: stage *${p.stage}*, health *${p.health}*.`,
    `- Specification: ${p.spec?.last ? `${p.spec.last.title} v${p.spec.last.version} (${p.spec.last.status})` : p.skipSteps?.includes('spec') ? 'skipped' : 'none'}`,
    `- Design: ${p.design.files} files, ${p.design.recordings} recordings, ${p.design.tours} tours, ${p.design.help} help sets`,
    `- Testing: ${p.testing.cases} cases, ${p.testing.runs} runs, pass rate ${pct(p.testing.passRate)}, coverage ${pct(p.testing.coveragePct)}${p.testing.failing ? `, **${p.testing.failing} failing**` : ''}`,
    `- Review: ${r.connected ? `${r.repo} connected` : 'no repository'}, ${r.reviews} reviews${r.last ? `, last ${r.last.code} ${r.last.gate ? `(${r.last.gate})` : `(${r.last.status})`}` : ''}`,
    `- Go-live: readiness ${p.golive.readiness.total ? `${pct(p.golive.readiness.percent)} done` : 'not scanned'}, ${p.golive.plans} cutover plans`,
    `Next: ${nextOf(p).text}.`,
  ]
  return lines.join('\n')
}

/**
 * One turn without AI.
 * @param {{tools: object, text: string, context: object, expect?: object}} o
 * @returns {Promise<{reply, options, pending, ui, steps, expect}>}
 */
export async function rulesTurn({ tools, text, context = {}, expect = null }) {
  const projects = await tools.projects()
  const views = createViews({ project: tools.project })
  const out = (reply, extra = {}) => ({ reply, options: [], blocks: [], pending: null, ui: [], steps: [], expect: null, ...extra })
  const blockOf = async (tool, result, args) => {
    const b = await views.view(tool, result, args, context)
    return b ? [b] : []
  }
  /** The guide's answer to a question, with the sections it comes from. */
  const docs = async (question, prefix = '') => {
    const r = await tools.get('search_docs').run({ query: question })
    const top = r.results[0]
    if (!top || top.score < 1) return null
    return out(`${prefix}**${top.title}**\n\n${top.text}`, { blocks: await blockOf('search_docs', { results: r.results.slice(1) }, {}), steps: [{ tool: 'search_docs', args: { query: question } }] })
  }
  const pendingOf = async (name, args, reply) => {
    const tool = tools.get(name)
    try {
      const a = tools.check(tool, args)
      return out(reply, { pending: { tool: name, args: a, card: await tool.confirm(a) } })
    } catch (e) {
      return out(e.message)
    }
  }
  const ui = async (name, args) => {
    try {
      return await tools.get(name).run(args)
    } catch {
      return null
    }
  }
  const askProject = (then, why) =>
    projects.length
      ? out(`${why} Which project?`, { options: projects.slice(0, 8).map((p) => p.name), expect: { kind: 'pickProject', then } })
      : out('There is no project yet. Shall I create one? Tell me its name.', { options: ['Create a project'], expect: { kind: 'projectName' } })

  // an answer to the question asked before
  let want = null
  let project = projectInText(text, projects)
  if (expect?.kind === 'projectName') {
    const repo = repoInText(text)
    const name = repo ? repo.name : String(text).trim().replace(/^["']|["']$/g, '')
    if (!name || /^(cancel|no|stop)$/i.test(name)) return out('Fine, no project then.')
    if (repo) return pendingOf('create_project', { name, repoUrl: repo.url, packs: 'security' }, `I will create **${name}** from ${repo.url} (public).`)
    return out(`Where is the code of **${name}**? Paste the address of its Git repository (a public one I connect right away; a private one needs a token in Settings), or say "later".`, { options: ['Later'], expect: { kind: 'projectRepo', name } })
  }
  if (expect?.kind === 'projectRepo' && expect.name) {
    const repo = repoInText(text)
    if (repo) return pendingOf('create_project', { name: expect.name, repoUrl: repo.url, packs: 'security' }, `I will create **${expect.name}** from ${repo.url} (public).`)
    if (/^(cancel|stop)$/i.test(String(text).trim())) return out('Fine, no project then.')
    return pendingOf('create_project', { name: expect.name, packs: 'security' }, `I will create **${expect.name}**; connect its repository afterwards in Settings.`)
  }
  if (expect?.kind === 'pickProject' && expect.then) {
    if (!project) return askProject(expect.then, `I don’t know "${text}".`)
    want = expect.then
  }
  if (expect?.kind === 'repoFor' && expect.projectID && repoInText(text)) {
    const r = repoInText(text)
    return pendingOf('connect_public_repository', { project: expect.projectID, url: r.url }, `I will connect ${r.url} as a public repository and pull its files.`)
  }
  if (expect?.kind === 'pickPr' && expect.then) {
    const n = String(text).match(/#?(\d{1,6})/)?.[1]
    if (n) want = { ...expect.then, number: Number(n), latest: false }
  }
  want ??= intentOf(text)
  if (!project && want.projectID) project = projects.find((p) => p.ID === want.projectID) ?? null
  // "list my projects" asks about all of them, also while one is open
  if (!project && context.projectID && want.intent !== 'projects') project = projects.find((p) => p.ID === context.projectID) ?? null
  const withProject = { ...want, projectID: project?.ID }

  // a question about something the user attached from the page: explaining it needs an AI; show it, and what the guide knows
  const added = context.attachments ?? []
  if (added.length && ['docs', 'unknown', 'help'].includes(want.intent)) {
    const guide = await docs(`${added[0].where.split('›').pop()} ${added[0].title}`)
    return out(`Explaining **${added[0].title}** needs an AI, and none answered. This is what it says${guide ? ', and the closest part of the QuickDev guide' : ''}:${guide ? '\n\n' + guide.reply : ''}`, {
      blocks: added.map((a) => [a, readableData(a.data)]).map(([a, data]) => ({ type: 'card', icon: 'attachment', title: a.title, subtitle: a.where, fields: data.length ? data.slice(0, 12) : [['Shown', a.text.slice(0, 400)]], actions: [] })),
    })
  }

  switch (want.intent) {
    case 'help':
      return out('I am **QuickDev Agent**. AI is off on this server (set `TOURD_LLM_PROVIDER` in `.env` to gemini or sap-ai-core for the full agent), but I can still do the common things:', { options: CAPABILITIES })

    case 'troubleshoot': {
      if (!project) {
        // no project open or named: the user's own recent errors, the guide's answer, and a project to check
        const errs = await tools.get('recent_errors').run({})
        const found = (errs.server?.length ?? 0) + (errs.page?.length ?? 0)
        const guide = await docs(text)
        const reply = `${found ? `I see **${found} recent error(s)** (below).` : 'I see no recent error on the server or on this page.'}${guide ? `\n\nFrom the guide: ${guide.reply}` : ''}\n\nWhich project is it about? I can check it.`
        return out(reply, { blocks: [...(found ? await blockOf('recent_errors', errs, {}) : []), ...(guide?.blocks ?? [])], options: projects.slice(0, 6).map((p) => `Check ${p.name} for problems`), steps: [{ tool: 'recent_errors', args: {} }] })
      }
      const d = await tools.get('diagnose_project').run({ project: project.ID })
      const bad = d.checks.filter((c) => c.state === 'error' || c.state === 'warn')
      const lines = bad.slice(0, 4).map((c) => `- **${c.title}**${c.detail ? `: ${c.detail}` : ''}${c.fix ? `\n  → ${c.fix}` : ''}`)
      const head = d.errors
        ? `I checked **${project.name}** and found **${d.errors} problem(s)**${d.warnings ? ` and ${d.warnings} warning(s)` : ''}:`
        : d.warnings
          ? `I checked **${project.name}**: no hard problem, ${d.warnings} warning(s):`
          : `I checked **${project.name}** (files, Git, file sync, reviews, AI, server and page errors) and found nothing wrong.`
      const guide = bad.length ? null : await docs(text)
      return out([head, ...lines, guide ? `\nFrom the guide: ${guide.reply}` : ''].filter(Boolean).join('\n'), { blocks: await blockOf('diagnose_project', d, { project: project.ID }), options: ['Show the recent errors'], steps: [{ tool: 'diagnose_project', args: { project: project.name } }] })
    }

    case 'errors': {
      const errs = await tools.get('recent_errors').run(project ? { project: project.ID } : {})
      const n = (errs.server?.length ?? 0) + (errs.page?.length ?? 0)
      return out(n ? `The newest errors${project ? ` of **${project.name}**` : ''}:` : `No error was reported recently${project ? ` for **${project.name}**` : ''}, neither by the server nor by this page.`, { blocks: await blockOf('recent_errors', errs, {}), options: project ? [`Check ${project.name} for problems`] : [], steps: [{ tool: 'recent_errors', args: project ? { project: project.name } : {} }] })
    }

    case 'health': {
      const h = await tools.get('server_health').run({})
      const ok = h.database?.ok !== false
      return out(`The server ${ok ? 'is up' : '**cannot reach its database**'}: version ${h.version || '—'}, AI ${h.ai?.on ? h.ai.label : 'off'}, ${h.lastDay.requestErrors.total} failed request(s) in the last day.`, { blocks: await blockOf('server_health', h, {}), steps: [{ tool: 'server_health', args: {} }] })
    }

    case 'docs':
      return (await docs(text)) ?? out('I found nothing about that in the QuickDev guide. Try other words, or ask for one of these:', { options: CAPABILITIES })

    case 'createProject':
      if (want.name && want.repo) return pendingOf('create_project', { name: want.name, repoUrl: want.repo.url, packs: 'security' }, `I will create **${want.name}** from ${want.repo.url} (public) and pull its files.`)
      if (want.name) return out(`Where is the code of **${want.name}**? Paste the address of its Git repository (a public one I connect right away; a private one needs a token in Settings), or say "later".`, { options: ['Later'], expect: { kind: 'projectRepo', name: want.name } })
      return out('What should the new project be called? (Usually the name of the app.) You can also paste the address of its Git repository.', { expect: { kind: 'projectName' } })

    case 'pullFiles': {
      if (!project) return askProject(withProject, 'Let’s pull the files from Git.')
      const info = await tools.get('repository_status').run({ project: project.ID })
      if (!info?.connection) {
        const go = await ui('connect_repository', { project: project.ID })
        return out(`**${project.name}** has no Git repository yet. I opened the settings: connect it there (public needs no token), or paste the address of a public repository here.`, { ui: go ? [go] : [], expect: { kind: 'repoFor', projectID: project.ID } })
      }
      return pendingOf('pull_files', { project: project.ID }, `Ready to pull the files of **${info.connection.name}**:`)
    }

    case 'gitStatus':
    case 'push': {
      if (!project) return askProject(withProject, 'Let’s look at Git.')
      let s
      try {
        s = await tools.get('git_status').run({ project: project.ID })
      } catch (e) {
        return out(e.message)
      }
      const blocks = await blockOf('git_status', s, { project: project.ID })
      const steps = [{ tool: 'git_status', args: { project: project.name } }]
      const n = s.changes.length
      if (!s.pulled) return out(`The files of **${project.name}** did not come from Git yet. Pull them first; changes made here are kept.`, { blocks, steps })
      if (want.intent === 'gitStatus' || !n) return out(n ? `**${project.name}** has ${n} file(s) that are not in Git yet.` : `Git has all files of **${project.name}**${s.behind ? ', and newer commits you can pull' : ''}.`, { blocks, steps })
      const isNew = want.pr || s.changes.some((c) => c.conflict)
      const r = await pendingOf('push_changes', { project: project.ID, message: `Changes from QuickDev (${n} file${n === 1 ? '' : 's'})`, ...(isNew ? { newBranch: `quickdev/${today()}`, pullRequest: true } : {}) }, 'Here is what I would push. For your own commit message or a choice of files, use "Commit and push" on the Files page.')
      return { ...r, steps }
    }

    case 'switchBranch': {
      if (!project) return askProject(withProject, 'Let’s change the branch.')
      if (want.branch) return pendingOf('switch_branch', { project: project.ID, branch: want.branch }, 'Ready to switch:')
      try {
        const rows = await tools.get('list_branches').run({ project: project.ID })
        return out('To which branch?', { options: rows.filter((b) => b.name).slice(0, 8).map((b) => `Switch ${project.name} to branch ${b.name}`) })
      } catch (e) {
        return out(e.message)
      }
    }

    case 'cutoverTasks': {
      if (!project) return askProject(withProject, 'Let’s look at the cutover.')
      try {
        const r = await tools.get('cutover_tasks').run({ project: project.ID })
        return out(`**${r.plan.name}** has ${r.total} task(s), ${r.tasks.filter((t) => t.status === 'done').length} done.`, { blocks: await blockOf('cutover_tasks', r, { project: project.ID }), steps: [{ tool: 'cutover_tasks', args: { project: project.name } }] })
      } catch (e) {
        return out(e.message)
      }
    }

    case 'copyRules': {
      if (!project) return askProject(withProject, 'Let’s copy the guidelines.')
      const others = projects.filter((p) => p.ID !== project.ID && p.ID !== want.fromID)
      const from = projects.find((p) => p.ID !== project.ID && String(text).toLowerCase().includes(`from ${p.name.toLowerCase()}`))
      if (from) return pendingOf('copy_rules', { project: project.ID, from: from.ID }, 'Here is what I would copy:')
      if (!others.length) return out('There is no other project to copy from.')
      return out(`From which project should **${project.name}** get its guidelines?`, { options: others.slice(0, 8).map((p) => `Copy rules from ${p.name} to ${project.name}`) })
    }

    case 'projects':
    case 'status': {
      const home = await tools.get('list_projects').run({})
      if (project) {
        const p = home.find((x) => x.ID === project.ID)
        if (!p) return out(`I could not read ${project.name}.`)
        const next = nextOf(p)
        return out(`**${p.name}**: next, ${next.text}.`, { blocks: [projectCard(p)], options: [next.option], steps: [{ tool: 'project_status', args: { project: p.name } }] })
      }
      if (!home.length) return out('There is no project yet. Create the first one: tell me its name, or paste the address of its Git repository.', { expect: { kind: 'projectName' } })
      const bad = home.filter((p) => p.health === 'bad')
      return out(`${home.length} project${home.length === 1 ? '' : 's'}${bad.length ? `; **${bad.length} need attention** (${bad.map((p) => p.name).join(', ')})` : ''}.`, { blocks: await blockOf('list_projects', home, {}), options: bad.slice(0, 3).map((p) => `Status of ${p.name}`), steps: [{ tool: 'list_projects', args: {} }] })
    }

    case 'review': {
      if (!project) return askProject(withProject, 'Let’s review the code.')
      const info = await tools.get('repository_status').run({ project: project.ID })
      if (!info?.connection) {
        const go = await ui('connect_repository', { project: project.ID })
        return out(`**${project.name}** has no Git repository connected yet. I opened the settings: connect GitHub or Azure DevOps there (a public repository needs no token; a token stays on the server), then ask me again.`, { ui: go ? [go] : [] })
      }
      if (want.sha) return pendingOf('start_review', { project: project.ID, kind: 'commit', sha: want.sha }, 'Ready to review this commit.')
      let number = want.number
      if (!number) {
        let pulls = []
        let raw = null
        try {
          raw = await tools.get('list_pull_requests').run({ project: project.ID, state: 'open' })
          pulls = Array.isArray(raw) ? raw : (raw?.pulls ?? raw?.items ?? [])
        } catch (e) {
          return out(`I could not read the pull requests: ${e.message}`)
        }
        if (!pulls.length) return out(`There is no open pull request in ${info.connection.name || 'the repository'}. Give me a commit to review instead, or a closed PR number.`, { expect: { kind: 'pickPr', then: withProject } })
        if (want.latest || pulls.length === 1) number = pulls[0].number
        else
          return out(`Which pull request of **${project.name}**? Press Review on its row.`, {
            blocks: await blockOf('list_pull_requests', raw, { project: project.ID }),
            steps: [{ tool: 'list_pull_requests', args: { project: project.name } }],
            expect: { kind: 'pickPr', then: withProject },
          })
      }
      return pendingOf('start_review', { project: project.ID, kind: 'pr', number }, `Ready to review pull request #${number}.`)
    }

    case 'findings': {
      if (!project) return askProject(withProject, 'Let’s look at the findings.')
      try {
        const r = await tools.get('review_findings').run({ project: project.ID, review: 'latest' })
        const f = Array.isArray(r.findings) ? r.findings : []
        return out(`**${r.review.code}** ${r.review.title ?? ''}: ${f.length} finding${f.length === 1 ? '' : 's'}.`, { blocks: await blockOf('review_findings', r, { project: project.ID }), steps: [{ tool: 'review_findings', args: { project: project.name } }] })
      } catch (e) {
        return out(e.message)
      }
    }

    case 'connect': {
      if (!project) return askProject(withProject, 'Let’s connect the repository.')
      if (want.repo) return pendingOf('connect_public_repository', { project: project.ID, url: want.repo.url }, `I will connect ${want.repo.url} as a public repository (no token) and pull its files. For a private one, use the form in Settings.`)
      const go = await ui('connect_repository', { project: project.ID })
      return out('I opened the settings: paste the repository address there. A public repository needs no token; for a private one enter an access token in the form, never in the chat. You can also paste a public address here.', { ui: go ? [go] : [], expect: { kind: 'repoFor', projectID: project.ID } })
    }

    case 'scan':
      if (!project) return askProject(withProject, 'Let’s scan for go-live readiness.')
      return pendingOf('scan_readiness', { project: project.ID }, `I will scan **${project.name}**.`)

    case 'cutover':
      if (!project) return askProject(withProject, 'Let’s plan the cutover.')
      return pendingOf('create_cutover_plan', { project: project.ID, name: want.name || `Cutover ${today()}`, type: 'rehearsal', fromReadiness: true }, 'Here is the plan I would create:')

    case 'testRun':
      if (!project) return askProject(withProject, 'Let’s create a test run.')
      return pendingOf('create_test_run', { project: project.ID, name: want.name || `Run ${today()}` }, 'Here is the run I would create:')

    case 'pack':
      if (!want.pack) return out('Which rule pack?', { options: ['Add security rule pack', 'Add cap rule pack', 'Add ui5 rule pack', 'Add js rule pack'] })
      if (!project) return askProject(withProject, 'Rules belong to a project.')
      return pendingOf('add_rule_pack', { project: project.ID, pack: want.pack }, `For ${project.name}:`)

    case 'recorder':
      return out('Here is the QuickDev Recorder.', { ui: [{ type: 'recorder' }] })

    case 'open': {
      if (want.area === 'home') return out('Here you go.', { ui: [await ui('open_page', { area: want.area })].filter(Boolean) })
      if (!project) return askProject(withProject, 'Sure.')
      const go = await ui('open_page', { project: project.ID, area: want.area, section: want.section })
      return out(go ? 'Here you go.' : 'I don’t know that page.', { ui: go ? [go] : [] })
    }

    default:
      return (await docs(text, '*From the QuickDev guide:* ')) ?? out('I did not get that. AI is off on this server, so I understand the common requests only, for example:', { options: CAPABILITIES })
  }
}
