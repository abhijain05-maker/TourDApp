// One door to both providers: after this, a review does not care whether the code is on GitHub or Azure DevOps.
import { createGithub } from './github.js'
import { createAzure } from './azure.js'

export { parseRepoUrl, RepoUrlError, hostAllowed } from './url.js'
export { GitError } from './http.js'

// tests replace the network here
const SLOT = Symbol.for('quickreview.fetch')
export const setGitFetch = (fn) => {
  globalThis[SLOT] = fn
}
const currentFetch = () => globalThis[SLOT] ?? globalThis.fetch

/** @param {{provider:string, apiBase:string, owner?:string, space?:string, repo:string, webUrl?:string}} conn */
export function connector(conn, token) {
  const options = { fetch: (...a) => currentFetch()(...a) }
  if (conn.provider === 'github') return createGithub(conn, token, options)
  if (conn.provider === 'azure') return createAzure(conn, token, options)
  throw new Error(`Unknown Git provider ${conn.provider}`)
}
