// The help of QuickDev's own apps (scripts/own-help/*.mjs -> app/<app>/tourd/): every topic must point at a control that exists in the
// views of the app, and the files in the repository must be what `npm run help:own` writes. A renamed control or a changed topic
// fails here with the command to run, instead of a help badge that silently disappears for users.
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { validateHelp } from '../../shared/help-schema.mjs'

describe('the help of the QuickDev apps', () => {
  it('fits the views and is up to date (npm run help:own)', () => {
    const r = spawnSync(process.execPath, ['scripts/build-own-help.mjs', '--check'], { encoding: 'utf8' })
    expect(`${r.stdout}${r.stderr}`.trim(), 'run: npm run help:own').not.toMatch(/does not fit|would (add|modify)/)
    expect(r.status).toBe(0)
  })

  // the shell (Home, dashboard, header) has few controls of its own; the areas have many
  const APPS = { quickdev: 15, 'designer-ui5': 100, quicktest: 100, quickreview: 35, techgen: 18 }

  for (const app of Object.keys(APPS))
    it(`${app}: help.json is valid, every topic has a text, and each id is used once`, () => {
      const help = JSON.parse(readFileSync(`app/${app}/tourd/help.json`, 'utf8'))
      const checked = validateHelp(help)
      expect(checked.ok).toBe(true)
      expect(checked.issues.filter((i) => i.severity === 'error')).toEqual([])
      expect(help.topics.length).toBeGreaterThanOrEqual(APPS[app])
      expect(new Set(help.topics.map((t) => t.id)).size).toBe(help.topics.length)
      for (const t of help.topics) {
        expect(t.text.length, t.id).toBeGreaterThan(20)
        expect(t.target.controlId, t.id).toBeTruthy()
        // a stable id of our own, never a generated one
        expect(t.target.controlId, t.id).not.toMatch(/^__/)
      }
    })

  it('the manifests find the help layer and the components start it', () => {
    for (const app of Object.keys(APPS)) {
      const manifest = readFileSync(`app/${app}/manifest.json`, 'utf8')
      expect(manifest, app).toContain('"tourd": "./tourd/"')
      // inside QuickDev each area starts its own help.json from the header's Help button (suiteAction / suiteHelp)
      expect(readFileSync(`app/${app}/Component.js`, 'utf8'), app).toMatch(/\.start\(sap\.ui\.require\.toUrl\("[\w/]*help\.json"\)/)
    }
  })
})
