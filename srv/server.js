// Loaded by CAP at startup, before the services: makes the variables of a local .env file available
// (GEMINI_API_KEY, AICORE_SERVICE_KEY, ...). Real environment variables win over the file.
import cds from '@sap/cds'
import { readFileSync } from 'node:fs'
import { loadAiCoreKeyFile, checkAiCoreKey } from './lib/llm/config.js'
import { registerSecurity } from './security.js'
import { registerPreview } from './preview.js'
import { registerExport } from './export.js'
import { registerQTestRoutes } from './qtest-routes.js'
import { registerReviewRoutes } from './review-routes.js'
import { registerDbUpdate } from './lib/db-update.js'
import { registerErrorWatch } from './lib/agent/diagnostics.js'

try {
  process.loadEnvFile('.env')
} catch (e) {
  if (e.code !== 'ENOENT') throw e
}

// AICORE_SERVICE_KEY_FILE=<path of the downloaded service key> instead of pasting the JSON into AICORE_SERVICE_KEY
const keyProblem =
  loadAiCoreKeyFile(process.env, (p) => readFileSync(p, 'utf8')) ?? checkAiCoreKey(process.env)
if (keyProblem) cds.log('tourd').warn(keyProblem)

// local SQLite: a new table of the data model is there after every restart of "cds watch" (before anything reads it)
registerDbUpdate()
// the guards come first; then the sandbox/live preview (/preview, /live) and the export bundle (/export)
cds.on('bootstrap', registerSecurity)
cds.on('bootstrap', registerPreview)
cds.on('bootstrap', registerExport)
cds.on('bootstrap', registerQTestRoutes) // QuickTest downloads (/qtest)
cds.on('bootstrap', registerReviewRoutes) // QuickReview reports (/quickreview/review/<id>/report.pdf)
// failed requests of every service go into the list the QuickDev Agent troubleshoots with (no logs, no bodies)
registerErrorWatch()
