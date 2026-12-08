// Writes the help of QuickDev's own SAPUI5 apps (the designer and QuickTest), the same way "Add the help to the project" does for
// any uploaded app: the topics (scripts/own-help/<app>.mjs) are checked against the controls of the app's own views, then the help
// layer, help.json, the manifest entry and the start in the Component are worked out by planHelpApply and written into the app.
//
//   node scripts/build-own-help.mjs            writes app/<app>/tourd/* of quickdev (the shell), designer-ui5, quicktest, quickreview, techgen
//   node scripts/build-own-help.mjs --check    writes nothing; exits 1 when a file would change (for CI)
//   node scripts/build-own-help.mjs quicktest  only one app
//
// Run it again after a change of a view (a control that was renamed or removed is reported), of a topic, or of player/.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createEmptyHelp, validateHelp } from '../shared/help-schema.mjs'
import { buildInventory } from '../srv/lib/context/inventory.js'
import { planHelpApply } from '../srv/lib/export/help-apply.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const check = args.includes('--check')
const apps = args.filter((a) => !a.startsWith('--'))
const TEXT = /\.(xml|json|js|mjs|properties|html|md)$/i
const SKIP_DIRS = new Set(['node_modules', 'lib', 'css'])

/** The text files of an app folder as [{ path: 'webapp/...', content }]: the app folder plays the part of a webapp. */
function loadApp(dir) {
  const out = []
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name)
      if (statSync(full).isDirectory()) {
        if (!SKIP_DIRS.has(name)) walk(full)
      } else if (TEXT.test(name) && statSync(full).size < 400_000)
        out.push({
          path: 'webapp/' + relative(dir, full).split(sep).join('/'),
          content: readFileSync(full, 'utf8').replace(/^﻿/, ''),
        })
    }
  }
  walk(dir)
  return out
}

const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** The help document of a definition (scripts/own-help/<app>.mjs). */
function helpOf(def) {
  const help = createEmptyHelp({ id: def.helpId, title: def.title })
  help.options = { ...help.options, ...def.options }
  help.topics = def.topics.map(([view, controlId, title, summary, text, note]) => ({
    id: slug(`${view}-${controlId}`),
    title,
    summary,
    text,
    note: note ?? '',
    links: [],
    target: { viewName: def.viewPrefix + view, controlId, fallbacks: [] },
    meta: { source: 'designer' },
  }))
  return help
}

let changed = 0
let failed = false
for (const name of apps.length ? apps : ['quickdev', 'designer-ui5', 'quicktest', 'quickreview', 'techgen']) {
  const def = (await import(pathToFileURL(join(ROOT, 'scripts/own-help', `${name}.mjs`)).href)).default
  const dir = join(ROOT, 'app', def.app)
  const files = loadApp(dir)
  const inventory = buildInventory(files)
  const help = helpOf(def)

  // the topics must be valid, and every control must exist in the views of the app: a renamed id is found here, not by a user
  const checked = validateHelp(help)
  const problems = checked.issues.filter((i) => i.severity === 'error').map((i) => `${i.path} ${i.message}`)
  for (const t of help.topics) {
    const view = inventory.views.find((v) => v.viewName === t.target.viewName)
    if (!view) problems.push(`${t.id}: the view ${t.target.viewName} does not exist`)
    else if (!inventory.controls.some((c) => c.viewName === t.target.viewName && c.localId === t.target.controlId))
      problems.push(`${t.id}: ${t.target.viewName} has no control with the id "${t.target.controlId}"`)
    if (t.summary.length > 120) problems.push(`${t.id}: the summary is longer than 120 characters`)
    if (t.title.length > 60) problems.push(`${t.id}: the title is longer than 60 characters`)
  }
  if (problems.length) {
    console.error(`${name}: the help does not fit the app:\n  - ${problems.join('\n  - ')}`)
    failed = true
    continue
  }

  const plan = planHelpApply({
    help,
    inventory,
    files,
    playerSource: readFileSync(join(ROOT, 'player/TourPlayer.js'), 'utf8'),
    helpSource: readFileSync(join(ROOT, 'player/HelpLayer.js'), 'utf8'),
  })
  if (!plan.ok) {
    console.error(`${name}: ${plan.blocking.map((b) => b.message).join('; ')}`)
    failed = true
    continue
  }
  for (const n of plan.notes) console.log(`${name}: note: ${n.message}`)
  const edits = plan.edits.filter((e) => e.action !== 'unchanged')
  for (const e of edits) {
    const target = join(dir, e.path.replace(/^webapp\//, ''))
    console.log(`${name}: ${check ? 'would ' : ''}${e.action} ${relative(ROOT, target).split(sep).join('/')}`)
    if (!check) {
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, e.after)
    }
  }
  console.log(`${name}: ${help.topics.length} topics, ${edits.length} file(s) ${check ? 'would change' : 'written'}`)
  changed += edits.length
}
if (failed || (check && changed)) process.exit(1)
