// QuickDev home and dashboard: the stage of a project, in the order Files → Design → Review → Testing → Go-live, and the
// steps a project skips.
import { describe, it, expect } from 'vitest'
import { stageOf, skippedOf, homeProject, STEPS } from '../../srv/lib/quickdev/summary.js'

const row = ({
  files = 0,
  tours = 0,
  connected = false,
  reviews = 0,
  cases = 0,
  plans = 0,
  checks = 0,
} = {}) => ({
  design: { files, tours, recordings: 0, help: 0 },
  review: { connected, reviews },
  testing: { cases },
  golive: { plans, readiness: { total: checks } },
})

describe('stageOf', () => {
  it('walks the steps in order, review before testing', () => {
    expect(STEPS).toEqual(['files', 'design', 'review', 'testing', 'golive'])
    expect(stageOf(row())).toBe('files')
    expect(stageOf(row({ files: 3 }))).toBe('design')
    expect(stageOf(row({ files: 3, tours: 1 }))).toBe('review')
    expect(stageOf(row({ files: 3, tours: 1, connected: true, reviews: 1 }))).toBe('testing')
    expect(stageOf(row({ files: 3, tours: 1, connected: true, reviews: 1, cases: 4 }))).toBe(
      'golive',
    )
    expect(
      stageOf(row({ files: 3, tours: 1, connected: true, reviews: 1, cases: 4, checks: 9 })),
    ).toBe('live')
  })

  it('moves past skipped steps', () => {
    expect(stageOf(row({ files: 3 }), ['design'])).toBe('review')
    expect(stageOf(row({ files: 3, tours: 1 }), ['review', 'testing'])).toBe('golive')
    expect(stageOf(row({ files: 3, tours: 1 }), ['review', 'testing', 'golive'])).toBe('live')
  })

  it('never skips files', () => {
    expect(stageOf(row(), ['files', 'design'])).toBe('files')
  })
})

describe('skippedOf', () => {
  it('reads the stored list: known steps only, in step order', () => {
    expect(skippedOf(null)).toEqual([])
    expect(skippedOf('')).toEqual([])
    expect(skippedOf('golive, review,files,nonsense')).toEqual(['review', 'golive'])
  })
})

describe('homeProject', () => {
  it('carries the skipped steps and uses them for the stage', () => {
    const p = homeProject(
      { ID: 'p1', name: 'App', skipSteps: 'review' },
      {
        design: { files: 2, tours: 1, recordings: 0, help: 0, scripts: 0 },
        testing: null,
        review: null,
        readiness: { total: 0, broken: 0, open: 0 },
        plans: [],
      },
    )
    expect(p.skipSteps).toEqual(['review'])
    expect(p.stage).toBe('testing')
  })
})
