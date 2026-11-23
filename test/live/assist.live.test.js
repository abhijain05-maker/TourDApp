import { describe, it, expect } from 'vitest'
import { createGeminiProvider } from '../../srv/lib/llm/gemini.js'
import { createSapAiCoreProvider } from '../../srv/lib/llm/sap-ai-core.js'
import { explainCheck } from '../../srv/lib/llm/explain.js'
import { writeRetrospective } from '../../srv/lib/llm/retro.js'
import { classifyPhases, mapColumnsWithAi } from '../../srv/lib/llm/runbook-import.js'
import { retroFacts } from '../../srv/lib/cutover/retro.js'
import { PHASE_IDS } from '../../srv/lib/cutover/catalog.js'

// Real calls, with made-up data only. The AI helpers of readiness and cutover (explain a check, retrospective, import of a
// spreadsheet runbook) against each provider that is configured (GEMINI_API_KEY / AICORE_SERVICE_KEY + AICORE_MODEL).
// Run with: npm run test:live -- assist   (put the keys in .env or the environment)
try {
  process.loadEnvFile('.env')
} catch {}

const item = {
  title: 'S4_DEV',
  categoryLabel: 'Destinations',
  kind: 'destination',
  severity: 'high',
  status: 'open',
  data: {
    summary: 'https://s4.example.com · BasicAuthentication · Internet',
    attrs: { authentication: 'BasicAuthentication', proxyType: 'Internet' },
    signals: [
      { level: 'info', message: 'Not defined in the project files, so it has to exist in BTP.' },
    ],
    verify: [
      'BTP cockpit > Connectivity > Destinations: "S4_DEV" exists and Check Connection works.',
    ],
  },
}

const t0 = '2026-12-01T20:00:00.000Z'
const at = (min) => new Date(new Date(t0).getTime() + min * 60_000).toISOString()
const facts = retroFacts({
  plan: {
    name: 'Rehearsal 1',
    type: 'rehearsal',
    status: 'done',
    startedAt: t0,
    finishedAt: at(150),
  },
  tasks: [
    {
      ID: 'a',
      title: 'Create destination S4_DEV',
      phase: 'prepare',
      plannedMinutes: 15,
      status: 'done',
      owner: 'Ben',
      startedAt: at(0),
      finishedAt: at(50),
    },
    {
      ID: 'b',
      title: 'Assign role collections',
      phase: 'post',
      plannedMinutes: 10,
      status: 'blocked',
      owner: 'Anna',
      note: 'Role collection was missing in the subaccount',
    },
  ],
  log: [{ taskID: 'b', text: 'Assign role collections: Planned → Blocked' }],
  plannedMinutes: 25,
})

for (const provider of [createGeminiProvider(), createSapAiCoreProvider()]) {
  const ready = provider.isConfigured() && !!provider.defaultModel()
  describe.skipIf(!ready)(`live: AI helpers with ${provider.label}`, () => {
    const complete = (r) => provider.complete(r)
    const model = provider.defaultModel()

    it('explains a check, ranking the causes by what the person sees', async () => {
      const { explanation } = await explainCheck({
        complete,
        item,
        symptom: '403 when calling $metadata',
        model,
      })
      console.log(
        `[${provider.id}] explain: ${explanation.causes.length} causes: ${explanation.causes.map((c) => c.title).join(' | ')}`,
      )
      expect(explanation.summary.length).toBeGreaterThan(10)
      expect(explanation.causes.length).toBeGreaterThanOrEqual(1)
      for (const c of explanation.causes) {
        expect(c.title).toBeTruthy()
        expect(c.check).toBeTruthy()
      }
    })

    it('reads the retrospective of a run', async () => {
      const { review } = await writeRetrospective({ complete, facts, model })
      console.log(`[${provider.id}] retrospective: ${review.summary}`)
      expect(review.summary.length).toBeGreaterThan(10)
      expect(review.problems.length).toBeGreaterThanOrEqual(1)
    })

    it('finds the columns of a sheet and sorts tasks into phases', async () => {
      const cols = await mapColumnsWithAi({
        complete,
        model,
        rows: [
          ['Titel des Runbooks'],
          ['Nr', 'Aktivität', 'Verantwortlich', 'Dauer (Min)'],
          ['1', 'Transporte einfrieren', 'Anna', '15'],
        ],
      })
      console.log(
        `[${provider.id}] columns: ${JSON.stringify(cols.columns)} header row ${cols.headerRow}`,
      )
      expect(cols.headerRow).toBe(1)
      expect(cols.columns.task).toBe(1)
      const found = await classifyPhases({
        complete,
        model,
        tasks: [
          { title: 'Smoke test with a test user' },
          { title: 'Deploy the mtar with cf deploy' },
          { title: 'Freeze transports in the source system' },
        ],
      })
      console.log(`[${provider.id}] phases: ${JSON.stringify(found)}`)
      for (const phase of Object.values(found)) expect(PHASE_IDS.has(phase)).toBe(true)
      expect(found[0]).toBe('verify')
    })
  })
}
