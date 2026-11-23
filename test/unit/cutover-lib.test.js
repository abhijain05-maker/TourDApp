// The pure parts of the cutover plan: when tasks run, and what a draft from the readiness checklist makes.
import { describe, it, expect } from 'vitest'
import {
  schedule,
  sortTasks,
  parseDeps,
  ScheduleError,
  draftTasks,
  reconcileDraft,
  meta,
} from '../../srv/lib/cutover/index.js'
import { summarizeTasks, gateOf } from '../../srv/lib/service/cutover.js'
import { scan } from '../../srv/lib/readiness/index.js'
import { readinessProject } from '../helpers/readiness-project.js'

const task = (ID, phase, minutes, extra = {}) => ({
  ID,
  phase,
  seq: extra.seq ?? 0,
  plannedMinutes: minutes,
  title: ID,
  ...extra,
})
const at = (s, id) => s.items.find((i) => i.ID === id)

describe('cutover schedule', () => {
  it('runs a runbook from top to bottom: phase first, then seq', () => {
    const tasks = [
      task('verify', 'verify', 5),
      task('b', 'execute', 20, { seq: 2 }),
      task('a', 'execute', 10, { seq: 1 }),
      task('freeze', 'freeze', 15),
    ]
    expect(sortTasks(tasks).map((t) => t.ID)).toEqual(['freeze', 'a', 'b', 'verify'])
    const s = schedule(tasks)
    expect(at(s, 'freeze')).toMatchObject({ startMin: 0, endMin: 15 })
    expect(at(s, 'a')).toMatchObject({ startMin: 15, endMin: 25 })
    expect(at(s, 'b')).toMatchObject({ startMin: 25, endMin: 45 })
    expect(at(s, 'verify')).toMatchObject({ startMin: 45, endMin: 50 })
    expect(s.totalMinutes).toBe(50)
  })

  it('lets a task run beside the others, and waits for the slowest dependency', () => {
    const tasks = [
      task('first', 'execute', 10, { seq: 1 }),
      task('beside', 'execute', 30, { seq: 2, dependsOn: '[]' }), // starts at the beginning
      task('join', 'execute', 5, { seq: 3, dependsOn: JSON.stringify(['first', 'beside']) }),
    ]
    const s = schedule(tasks)
    expect(at(s, 'beside')).toMatchObject({ startMin: 0, endMin: 30 })
    expect(at(s, 'join')).toMatchObject({ startMin: 30, endMin: 35 })
    expect(s.totalMinutes).toBe(35)
    // the critical path is the one that made "join" wait: beside -> join
    expect(
      s.items
        .filter((i) => i.critical)
        .map((i) => i.ID)
        .sort(),
    ).toEqual(['beside', 'join'])
  })

  it('leaves the rollback and hypercare tasks out of the planned time', () => {
    const s = schedule([
      task('a', 'execute', 10),
      task('care', 'hypercare', 120),
      task('back', 'rollback', 60),
    ])
    expect(s.totalMinutes).toBe(10)
    expect(s.items.map((i) => i.ID)).toEqual(['a'])
  })

  it('refuses tasks that wait for each other in a circle', () => {
    const tasks = [
      task('a', 'execute', 5, { seq: 1, dependsOn: JSON.stringify(['b']) }),
      task('b', 'execute', 5, { seq: 2, dependsOn: JSON.stringify(['a']) }),
    ]
    expect(() => schedule(tasks)).toThrow(ScheduleError)
  })

  it('ignores a dependency that is gone, and reads the stored list', () => {
    expect(parseDeps(null)).toBeNull()
    expect(parseDeps('')).toBeNull()
    expect(parseDeps('not json')).toBeNull()
    expect(parseDeps('["x","y"]')).toEqual(['x', 'y'])
    const s = schedule([task('a', 'execute', 10, { dependsOn: '["gone"]' })])
    expect(at(s, 'a')).toMatchObject({ startMin: 0, endMin: 10 })
  })
})

describe('draft from the readiness checklist', () => {
  const r = scan(readinessProject())
  const items = r.items.map((i) => ({
    category: i.category,
    kind: i.kind,
    title: i.title,
    itemKey: i.key,
    attrs: i.attrs,
    verify: i.verify,
  }))
  const drafted = draftTasks(items)

  it('makes a standard runbook even for an empty project', () => {
    const t = draftTasks([])
    expect(t.map((x) => x.phase)).toEqual(
      expect.arrayContaining([
        'prepare',
        'freeze',
        'execute',
        'post',
        'verify',
        'decide',
        'hypercare',
        'rollback',
      ]),
    )
    expect(t.find((x) => x.sourceKey === 'std:decision')).toBeTruthy()
  })

  it('makes tasks for the destinations, services and roles of the project', () => {
    const titles = drafted.map((t) => t.title)
    expect(titles).toContain('Create or update destination S4_DEV')
    expect(titles).toContain('Check the connection of destination S4_DEV')
    expect(titles.some((t) => t.startsWith('Activate service'))).toBe(true)
    expect(titles).toContain('Check that the XSUAA instance was updated from xs-security.json')
    expect(titles).toContain('Open every app from the Work Zone site with a test user')
    expect(titles).toContain('Deploy the process definitions to SAP Build Process Automation')
    // the steps of the readiness check become the steps of the task
    const dest = drafted.find((t) => t.title === 'Create or update destination S4_DEV')
    expect(dest.detail).toContain('1. ')
    expect(dest.rollback).toContain('Restore the previous')
  })

  it('prepares the S/4HANA backend before the deployment, for S/4HANA Cloud and on-premise alike', () => {
    const byTitle = (start) => drafted.find((t) => t.title.startsWith(start))
    const access = byTitle('Set up the technical access to the S/4HANA backend')
    expect(access.phase).toBe('prepare')
    // one task names both variants
    expect(access.detail).toContain('S/4HANA Cloud')
    expect(access.detail).toContain('Communication Arrangements')
    expect(access.detail).toContain('On-premise / private cloud')
    expect(access.detail).toContain('PFCG')
    const connector = byTitle('Allow the S/4HANA system in the Cloud Connector')
    expect(connector.phase).toBe('prepare')
    expect(connector.detail).toContain('Skip this task for S/4HANA Cloud')
    expect(byTitle('Check the trust and the login method').detail).toContain('PrincipalPropagation')
    // the services are activated and the destinations made before the application is deployed
    expect(byTitle('Activate service').phase).toBe('prepare')
    expect(byTitle('Create or update destination').phase).toBe('prepare')
    // and checked after it
    expect(byTitle('Check the connection of destination').phase).toBe('verify')
  })

  it('has no backend tasks for a project that talks to no backend', () => {
    const none = draftTasks([{ category: 'apis', kind: 'served', title: 'Svc', itemKey: 'a' }])
    expect(none.some((t) => t.title.includes('S/4HANA'))).toBe(false)
    expect(none.some((t) => t.title.startsWith('Create or update destination'))).toBe(false)
  })

  it('does not count a destination to the own service of the project as a backend', () => {
    const internal = [
      {
        category: 'destinations',
        kind: 'destination',
        title: 'app-srv',
        itemKey: 'd',
        attrs: { url: '~{srv-api/srv-url}' },
      },
    ]
    expect(draftTasks(internal).some((t) => t.title.includes('S/4HANA'))).toBe(false)
    // the destination itself is still made and checked
    expect(
      draftTasks(internal).some((t) => t.title === 'Create or update destination app-srv'),
    ).toBe(true)
    const external = [{ ...internal[0], attrs: { url: 'https://s4.example.com' } }]
    expect(draftTasks(external).some((t) => t.title.includes('S/4HANA'))).toBe(true)
  })

  it('follows the order of a CAP deployment: pre-deployment, build, deploy, post-deployment, verify', () => {
    const order = [
      'prepare',
      'freeze',
      'execute',
      'post',
      'verify',
      'decide',
      'hypercare',
      'rollback',
    ]
    const at = (key) => order.indexOf(drafted.find((t) => t.sourceKey === key).phase)
    expect(at('std:mtaext')).toBeLessThan(at('std:build'))
    expect(drafted.find((t) => t.sourceKey === 'std:build').phase).toBe('execute')
    expect(drafted.find((t) => t.sourceKey === 'std:deploy').phase).toBe('execute')
    expect(drafted.find((t) => t.sourceKey === 'std:health').phase).toBe('post')
    // roles and Work Zone are set after the deployment, hypercare comes last
    expect(drafted.find((t) => t.title.startsWith('Create role collection')).phase).toBe('post')
    expect(drafted.find((t) => t.title.startsWith('Update the content provider')).phase).toBe(
      'post',
    )
    expect(drafted.filter((t) => t.phase === 'hypercare').length).toBeGreaterThanOrEqual(3)
    expect(drafted.find((t) => t.sourceKey === 'std:build').detail).toContain('mbt build')
  })

  it('plans the hypercare outside of the planned time', () => {
    const tasks = drafted.map((t, i) => ({
      ID: 't' + i,
      phase: t.phase,
      seq: i,
      plannedMinutes: t.minutes,
    }))
    const all = schedule(tasks).totalMinutes
    const without = schedule(
      tasks.filter((t) => t.phase !== 'hypercare' && t.phase !== 'rollback'),
    ).totalMinutes
    expect(all).toBe(without)
  })

  it('gives every task its own stable key', () => {
    const keys = drafted.map((t) => t.sourceKey)
    expect(new Set(keys).size).toBe(keys.length)
    expect(draftTasks(items).map((t) => t.sourceKey)).toEqual(keys)
  })

  it('knows every phase it uses', () => {
    const phases = new Set(meta().phases.map((p) => p.id))
    for (const t of drafted) expect(phases.has(t.phase)).toBe(true)
  })

  it('adds only what is missing, keeps what a person edited, and marks what is no longer needed', () => {
    const existing = drafted.slice(0, 5).map((d, i) => ({
      ID: `t${i}`,
      sourceKey: d.sourceKey,
      phase: d.phase,
      origin: 'generated',
      title: d.title,
      detail: d.detail,
      rollback: d.rollback,
      edited: false,
      stale: false,
    }))
    existing[1].edited = true
    existing[1].title = 'My own wording'
    existing[2].title = 'Old wording' // not edited: the draft puts the new wording back
    existing.push({
      ID: 'gone',
      sourceKey: 'destination:destinations:destination:GONE:0',
      origin: 'generated',
      title: 'x',
      edited: false,
      stale: false,
    })
    existing.push({ ID: 'mine', sourceKey: null, origin: 'manual', title: 'y', stale: false })
    const result = reconcileDraft(existing, drafted)
    expect(result.insert.length).toBe(drafted.length - 5)
    expect(result.update.map((u) => u.ID)).toEqual(['t2'])
    expect(result.update[0].set.title).toBe(drafted[2].title)
    expect(result.stale).toEqual(['gone'])
  })

  it('moves a task the draft put in another phase, unless a person changed it or ordered it', () => {
    const d = drafted.find((t) => t.sourceKey === 'std:health')
    const row = (extra) => ({
      ID: 'x',
      sourceKey: d.sourceKey,
      origin: 'generated',
      phase: 'execute',
      title: d.title,
      detail: d.detail,
      rollback: d.rollback,
      ...extra,
    })
    expect(reconcileDraft([row()], [d]).update).toEqual([{ ID: 'x', set: { phase: 'post' } }])
    expect(reconcileDraft([row({ edited: true })], [d]).update).toEqual([])
    expect(reconcileDraft([row({ dependsOn: '[]' })], [d]).update).toEqual([])
  })

  it('brings a task back when the draft makes it again', () => {
    const d = drafted[0]
    const result = reconcileDraft(
      [
        {
          ID: 'a',
          sourceKey: d.sourceKey,
          phase: d.phase,
          origin: 'generated',
          title: d.title,
          detail: d.detail,
          rollback: d.rollback,
          stale: true,
        },
      ],
      [d],
    )
    expect(result.update).toEqual([{ ID: 'a', set: { stale: false } }])
    expect(result.fresh).toEqual(['a'])
  })
})

describe('cutover numbers', () => {
  it('counts progress without the off-plan tasks', () => {
    const s = summarizeTasks([
      { phase: 'execute', status: 'done' },
      { phase: 'execute', status: 'skipped' },
      { phase: 'verify', status: 'planned' },
      { phase: 'verify', status: 'blocked' },
      { phase: 'rollback', status: 'planned' },
      { phase: 'hypercare', status: 'planned' },
    ])
    expect(s).toMatchObject({ total: 4, done: 1, skipped: 1, blocked: 1, planned: 1, offPlan: 2 })
    expect(s.progress).toBe(0.5)
  })

  it('says go when the readiness checklist is clear, and no-go with the reasons when it is not', () => {
    expect(gateOf([]).state).toBe('unknown')
    expect(gateOf([{ status: 'working', severity: 'high' }, { status: 'na' }]).state).toBe('go')
    const bad = gateOf([
      { title: 'S4_DEV', status: 'broken', severity: 'high' },
      { title: 'role', status: 'open', severity: 'high' },
      { title: 'minor', status: 'open', severity: 'low' },
      { title: 'gone', status: 'broken', severity: 'high', present: false },
    ])
    expect(bad).toMatchObject({ state: 'nogo', blockerCount: 2, total: 3, open: 2, broken: 1 })
    expect(bad.blockers.map((b) => b.title)).toEqual(['S4_DEV', 'role'])
  })
})
