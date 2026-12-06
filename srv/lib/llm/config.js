// Switches that let an operator turn AI providers off without touching code.
//   TOURD_DISABLE_AI=1                 -> only the rule-based generator is available
//   TOURD_DISABLED_PROVIDERS=gemini    -> comma separated provider ids to disable
export function providerDisabled(env, id) {
  if (env.TOURD_DISABLE_AI === '1') return true
  return (env.TOURD_DISABLED_PROVIDERS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(id)
}

/**
 * The AI Core service key is one line of JSON, awkward to paste into a .env file. AICORE_SERVICE_KEY_FILE names the
 * file the key was downloaded as (a path, quotes allowed); its content is made the one-line value the SAP Cloud SDK reads.
 * A key that is set already wins. Returns a sentence when something is wrong (the server logs it), else null.
 */
export function loadAiCoreKeyFile(env, readFile) {
  const path = String(env.AICORE_SERVICE_KEY_FILE ?? '').trim().replace(/^["']|["']$/g, '')
  if (!path || env.AICORE_SERVICE_KEY) return null
  let text
  try {
    text = readFile(path)
  } catch (e) {
    return `AICORE_SERVICE_KEY_FILE: cannot read "${path}" (${e.code ?? e.message})`
  }
  try {
    env.AICORE_SERVICE_KEY = JSON.stringify(JSON.parse(String(text).replace(/^﻿/, '')))
  } catch {
    return `AICORE_SERVICE_KEY_FILE: "${path}" is not a JSON service key`
  }
  return null
}

/**
 * Checks AICORE_SERVICE_KEY at startup, so a broken key is reported when the server starts instead of at the first AI
 * call. The usual cause: JSON pasted into .env without quotes is cut at the first "#" (Node reads the rest as a
 * comment), and client secrets can contain "#". Returns a sentence when something is wrong, else null.
 */
export function checkAiCoreKey(env) {
  const raw = env.AICORE_SERVICE_KEY
  if (!raw) return null
  const hint =
    "wrap the JSON in single quotes in .env (AICORE_SERVICE_KEY='{...}') or use AICORE_SERVICE_KEY_FILE"
  let key
  try {
    key = JSON.parse(raw)
  } catch {
    return `AICORE_SERVICE_KEY is not valid JSON (${raw.length} characters read); ${hint}`
  }
  const missing = ['clientid', 'clientsecret', 'url'].filter((k) => !key?.[k])
  if (!key?.serviceurls?.AI_API_URL) missing.push('serviceurls.AI_API_URL')
  if (missing.length)
    return `AICORE_SERVICE_KEY lacks ${missing.join(', ')}: use the complete service key of the AI Core instance`
  return null
}
