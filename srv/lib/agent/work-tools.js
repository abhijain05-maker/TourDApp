// QuickDev Agent: the tools that work inside a project's data: Git (what is not pushed yet, push, branches, pull requests),
// the tasks of a cutover plan and the items of the readiness checklist. Same rules as tools.js: write tools are confirmed.
import cds from '@sap/cds'
import { sortTasks } from '../cutover/index.js'

const short = (s, n = 500) => (s && String(s).length > n ? String(s).slice(0, n) + '…' : s || undefined)
const TASK_STATUS = ['planned', 'running', 'done', 'blocked', 'skipped']

export function workTools({ ask, askJson, project, ToolError }) {
  const T = cds.entities('tourd')
  const P = { project: { type: 'string', required: true, desc: 'project name or ID' } }
  const PLAN = { plan: { type: 'string', desc: 'name or ID of the cutover plan; default the one changed last' } }

  const planOf = async (p, ref) => {
    const plans = await SELECT.from(T.CutoverPlans).columns('ID', 'name', 'type', 'status', 'plannedStart').where({ project_ID: p.ID }).orderBy('modifiedAt desc')
    const low = String(ref ?? '').trim().toLowerCase()
    const hit = !low ? plans[0] : (plans.find((x) => x.ID === low || x.name.toLowerCase() === low) ?? plans.find((x) => x.name.toLowerCase().includes(low)))
    if (!hit) throw new ToolError(plans.length ? `There is no cutover plan "${ref}". The plans are: ${plans.map((x) => x.name).join(', ')}.` : `${p.name} has no cutover plan yet.`)
    return hit
  }
  /** The tasks as the runbook numbers them: by phase, then seq. */
  const tasksOf = async (planID) => sortTasks(await SELECT.from(T.CutoverTasks).where({ plan_ID: planID })).map((t, i) => ({ ...t, number: i + 1 }))
  const taskOf = async (p, a) => {
    const ref = String(a.task ?? '').trim()
    // an ID names the task in whatever plan of the project it is (the user attached it from the page)
    if (/^[0-9a-f-]{36}$/i.test(ref)) {
      const row = await SELECT.one.from(T.CutoverTasks).columns('plan_ID').where({ ID: ref })
      const plan = row && (await SELECT.one.from(T.CutoverPlans).columns('ID', 'name').where({ ID: row.plan_ID, project_ID: p.ID }))
      if (plan) return { plan, task: (await tasksOf(plan.ID)).find((t) => t.ID === ref) }
      throw new ToolError(`${p.name} has no such cutover task`)
    }
    const plan = await planOf(p, a.plan)
    const tasks = await tasksOf(plan.ID)
    const n = /^#?(\d+)$/.exec(ref)?.[1]
    const low = ref.toLowerCase()
    const named = tasks.filter((t) => t.title.toLowerCase().includes(low))
    const task = n ? tasks[Number(n) - 1] : (tasks.find((t) => t.title.toLowerCase() === low) ?? (named.length === 1 ? named[0] : null))
    if (!task) throw new ToolError(!n && named.length > 1 ? `Several tasks match "${ref}": ${named.slice(0, 6).map((t) => `#${t.number} ${t.title}`).join(', ')}. Give the number.` : `"${plan.name}" has no task "${ref}"`)
    return { plan, task }
  }

  const gitOf = async (p) => {
    const s = await askJson('ReviewService', 'gitStatus', { projectID: p.ID })
    return { ...s, project: p.name, projectID: p.ID, repository: s.connection?.name, connection: undefined, job: s.job && { kind: s.job.kind, status: s.job.status, text: s.job.text, conflicts: s.job.conflicts } }
  }
  const pathsOf = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/[\n,;]+/)).map((x) => String(x).trim()).filter(Boolean)
  // the browser waits for the job and tells in the chat how it ended
  const watch = (r) => ({ type: 'git', projectID: r.projectID })

  return [
    {
      name: 'git_status',
      kind: 'read',
      description: 'Git of a project: its branch, whether it may push (canPush), whether Git has newer commits (behind), and the files that are not in Git yet (changes; conflict: Git changed the same file), also generated tours, help and tests that were added to the project.',
      params: P,
      run: async (a) => gitOf(await project(a.project)),
    },
    {
      name: 'push_changes',
      kind: 'write',
      description:
        'Commits the project’s changed files (tours, help, tests, edits) and pushes them to Git. Check git_status first. newBranch: push to a new branch (the project then works on it), e.g. when the user wants a pull request, the branch is protected, or there are conflicts; pullRequest: also open a pull request from the new branch. paths: only these files (comma separated). Write a clear commit message yourself when the user gives none.',
      params: { ...P, message: { type: 'string', required: true }, newBranch: { type: 'string' }, pullRequest: { type: 'boolean' }, paths: { type: 'string' } },
      confirm: async (a) => {
        const s = await gitOf(await project(a.project))
        if (!s.canPush) throw new ToolError('This repository has no access token, so QuickDev can only read it. Enter one that may write in Settings (connect_repository opens it).')
        const only = new Set(pathsOf(a.paths))
        const files = s.changes.filter((c) => !only.size || only.has(c.path))
        if (!files.length) throw new ToolError(s.pulled ? 'There is nothing to push: Git has these files already.' : 'The files did not come from Git yet: pull them first (pull_files); changes are kept.')
        const both = files.filter((c) => c.conflict)
        if (both.length && !a.newBranch) throw new ToolError(`Git changed the same files since the last pull: ${both.map((c) => c.path).join(', ')}. Push to a new branch (newBranch), or pull on the Files page and choose whose version stays.`)
        return {
          title: 'Commit and push to Git',
          lines: [
            ['Repository', s.repository],
            ['Branch', a.newBranch ? `${a.newBranch} (new, from ${s.branch})` : s.branch],
            ...(a.newBranch && a.pullRequest ? [['Pull request', `into ${s.branch}`]] : []),
            ['Message', a.message],
            [`Files (${files.length})`, files.slice(0, 8).map((c) => `${c.status[0].toUpperCase()} ${c.path}`).join(', ') + (files.length > 8 ? ', …' : '')],
          ],
          button: 'Commit and push',
        }
      },
      run: async (a) => {
        const p = await project(a.project)
        await ask('ReviewService', 'pushChanges', { projectID: p.ID, message: a.message, paths: pathsOf(a.paths), newBranch: a.newBranch || null, pullRequest: !!(a.newBranch && a.pullRequest), target: null })
        return { projectID: p.ID, project: p.name }
      },
      done: (r) => ({ text: `Pushing the changes of **${r.project}** to Git…`, ui: [watch(r)] }),
    },
    {
      name: 'switch_branch',
      kind: 'write',
      description: 'Changes the branch a project works on (an existing branch; list_branches). Its files are pulled; changes not pushed yet come along.',
      params: { ...P, branch: { type: 'string', required: true } },
      confirm: async (a) => ({ title: 'Switch branch', lines: [['Project', (await project(a.project)).name], ['Branch', a.branch], ['Changes not pushed', 'come along']], button: 'Switch' }),
      run: async (a) => {
        const p = await project(a.project)
        await ask('ReviewService', 'switchBranch', { projectID: p.ID, branch: a.branch, conflicts: null })
        return { projectID: p.ID, project: p.name, branch: a.branch }
      },
      done: (r) => ({ text: `Switching **${r.project}** to ${r.branch}…`, ui: [watch(r)] }),
    },
    {
      name: 'create_branch',
      kind: 'write',
      description: 'Creates a Git branch from the commit the project’s files are from, and lets the project work on it. To push changes to a new branch use push_changes with newBranch instead.',
      params: { ...P, name: { type: 'string', required: true, desc: 'e.g. feature/guided-tour' } },
      confirm: async (a) => ({ title: 'Create branch', lines: [['Project', (await project(a.project)).name], ['New branch', a.name]], button: 'Create branch' }),
      run: async (a) => {
        const p = await project(a.project)
        const c = await askJson('ReviewService', 'createBranch', { projectID: p.ID, name: a.name })
        return { projectID: p.ID, project: p.name, branch: c.branch }
      },
      done: (r) => ({ text: `Branch **${r.branch}** is created; ${r.project} works on it now.` }),
    },
    {
      name: 'create_pull_request',
      kind: 'write',
      description: 'Opens a pull request from the project’s branch (already pushed) into another branch (default: the default branch). For changes that are not pushed yet use push_changes with newBranch and pullRequest.',
      params: { ...P, title: { type: 'string', required: true }, description: { type: 'string' }, target: { type: 'string' } },
      confirm: async (a) => {
        const p = await project(a.project)
        const c = (await askJson('ReviewService', 'projectInfo', { projectID: p.ID }))?.connection
        if (!c) throw new ToolError(`${p.name} has no Git repository yet.`)
        return { title: 'Create pull request', lines: [['Repository', c.name], ['From', c.branch], ['Into', a.target || c.defaultBranch], ['Title', a.title], ...(a.description ? [['Description', short(a.description, 300)]] : [])], button: 'Create pull request' }
      },
      run: async (a) => {
        const p = await project(a.project)
        const r = await askJson('ReviewService', 'createPullRequest', { projectID: p.ID, title: a.title, description: a.description || '', target: a.target || null })
        return { projectID: p.ID, project: p.name, ...r }
      },
      done: (r) => ({ text: `Pull request **#${r.number}** from ${r.source} into ${r.target} is open${r.url ? `: ${r.url}` : ''}.` }),
    },

    {
      name: 'cutover_tasks',
      kind: 'read',
      description: 'The tasks (activities) of a cutover plan in runbook order: number, phase, title, what to do, rollback, owner, minutes, status, note. task: only this one (number, title or ID), with its full text.',
      params: { ...P, ...PLAN, task: { type: 'string' }, status: { type: 'string', enum: TASK_STATUS } },
      run: async (a) => {
        const p = await project(a.project)
        const shape = (t, n) => ({ ID: t.ID, number: t.number, phase: t.phase, title: t.title, what: short(t.detail, n), rollback: short(t.rollback, n), owner: t.owner || undefined, minutes: t.plannedMinutes, status: t.status, note: short(t.note, n) })
        if (a.task) {
          const { plan, task } = await taskOf(p, a)
          return { project: p.name, plan: { ID: plan.ID, name: plan.name }, total: 1, tasks: [shape(task, 4000)] }
        }
        const plan = await planOf(p, a.plan)
        const all = (await tasksOf(plan.ID)).filter((t) => !a.status || t.status === a.status)
        // many tasks: short texts, or the list does not fit into one answer to the model
        return { project: p.name, plan, total: all.length, tasks: all.slice(0, 60).map((t) => (all.length > 12 ? { number: t.number, phase: t.phase, title: t.title, owner: t.owner || undefined, minutes: t.plannedMinutes, status: t.status } : shape(t, 300))) }
      },
    },
    {
      name: 'readiness_items',
      kind: 'read',
      description: 'The items of the go-live readiness checklist: title, category, severity, what the scan found, answer (open, working, broken, na), note, owner. search: words of the title; status: only these.',
      params: { ...P, search: { type: 'string' }, status: { type: 'string', enum: ['open', 'working', 'broken', 'na'] } },
      run: async (a) => {
        const p = await project(a.project)
        const rows = await SELECT.from(T.ReadinessItems).columns('ID', 'title', 'category', 'severity', 'level', 'status', 'note', 'owner', 'data').where({ project_ID: p.ID, present: true }).orderBy('category', 'title')
        const words = String(a.search ?? '').toLowerCase().split(/\s+/).filter(Boolean)
        const all = rows.filter((r) => (!a.status || r.status === a.status) && words.every((w) => r.title.toLowerCase().includes(w)))
        return { project: p.name, total: all.length, items: all.slice(0, 40).map(({ data, ID, note, ...r }) => ({ ...r, note: short(note, 200), found: all.length > 5 ? undefined : short(data, 1200) })) }
      },
    },
    {
      name: 'update_cutover_task',
      kind: 'write',
      description: 'Changes one task of a cutover plan: status, owner, note, steps (detail), rollback or planned minutes. task: its number, title or ID. Only the given fields change; a text replaces the old one.',
      params: { ...P, ...PLAN, task: { type: 'string', required: true }, status: { type: 'string', enum: TASK_STATUS }, owner: { type: 'string' }, note: { type: 'string' }, detail: { type: 'string', desc: 'the steps, one per line' }, rollback: { type: 'string' }, plannedMinutes: { type: 'number' } },
      confirm: async (a) => {
        const { plan, task } = await taskOf(await project(a.project), a)
        // confirmed by ID: a task inserted before the user presses the button must not shift the number to another one
        a.task = task.ID
        const fields = [['Status', a.status], ['Owner', a.owner], ['Note', a.note], ['Steps', a.detail], ['Rollback', a.rollback], ['Minutes', a.plannedMinutes]].filter(([, v]) => v != null && v !== '')
        if (!fields.length) throw new ToolError('Say what to change: status, owner, note, detail, rollback or plannedMinutes')
        return { title: 'Change cutover task', lines: [['Plan', plan.name], ['Task', `#${task.number} ${task.title}`], ...fields.map(([k, v]) => [k, String(v)])], button: 'Change' }
      },
      run: async (a) => {
        const p = await project(a.project)
        const { task } = await taskOf(p, a)
        const v = (x) => (x == null || x === '' ? null : x)
        await ask('TourService', 'updateCutoverTask', { taskID: task.ID, phase: null, title: null, detail: v(a.detail), rollback: v(a.rollback), owner: v(a.owner), plannedMinutes: v(a.plannedMinutes) === null ? null : Number(a.plannedMinutes), dependsOn: null, status: v(a.status), note: v(a.note) })
        return { projectID: p.ID, project: p.name, task: task.title, number: task.number }
      },
      done: (r) => ({ text: `Task **#${r.number} ${r.task}** is changed.`, ui: [{ type: 'reload', what: 'cutover' }] }),
    },
  ]
}
