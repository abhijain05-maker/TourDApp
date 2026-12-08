// The HTTP calls of the Git connectors. Errors are turned into sentences a developer can act on; the token is never
// part of a message. `fetch` is passed in so the tests can answer without a network.

export class GitError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

const TIMEOUT_MS = 30_000
const DOWNLOAD_TIMEOUT_MS = 120_000
export const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024

/** What a refused write (a commit, a branch, a pull request) means; null: the same as for a read. */
function writeError(status, name, body) {
  const text = String(body ?? '')
  if (/fast.?forward|TF401028|already been updated|reference already exists.*stale/i.test(text)) return new GitError('The branch got new commits in the meantime. Try again.', 409)
  if (/protected|policy|policies|TF402455|rule violations?/i.test(text))
    return new GitError('The branch is protected: changes get into it with a pull request. Push to a new branch and create a pull request.', 409)
  if (/pull request already exists|TF401179/i.test(text)) return new GitError('There is already an open pull request for this branch: the pushed changes are part of it.', 409)
  if (/reference already exists|TF401029/i.test(text)) return new GitError('A branch with this name exists already: choose another name.', 409)
  if (/no commits between/i.test(text)) return new GitError('The branch has nothing the target branch does not have: there is nothing to put into a pull request.', 409)
  if (status === 403 || status === 404)
    return new GitError(
      `The token may read but not write. ${name === 'GitHub' ? 'Give it "Contents: read and write" and "Pull requests: read and write" (a classic token: the scope "repo")' : 'Give it the scope "Code (Read & write)"'}, then enter it in Settings.`,
      403,
    )
  if (status === 400 || status === 409 || status === 422) return new GitError(`${name} did not accept the change: ${text.slice(0, 300) || status}`, 409)
  return null
}

export function friendlyGitError(status, provider, body = '', anonymous = false, write = false) {
  const name = provider === 'azure' ? 'Azure DevOps' : 'GitHub'
  if (write && !/rate limit/i.test(body)) {
    const e = writeError(status, name, body)
    if (e) return e
  }
  // without a token only public repositories can be read: say what to do instead of blaming a token
  if (anonymous) {
    if ((status === 403 || status === 429) && /rate limit/i.test(body))
      return new GitError(`${name} allows only a few requests an hour without a token, and they are used up. Add an access token (Private) or try again later.`, 429)
    if (status === 401 || status === 203 || status === 403 || status === 404)
      return new GitError(`${name} does not let QuickDev read this repository without a token: it is private, or the address is wrong. Choose "Private" and add an access token.`, 404)
  }
  if (status === 401 || status === 203)
    return new GitError(`${name} rejected the token. Check that it is correct and has not expired.`, 401)
  if (status === 403) {
    if (/rate limit/i.test(body)) return new GitError(`${name} rate limit reached. Try again in a few minutes.`, 429)
    return new GitError(`The token has no permission for this. ${name === 'GitHub' ? 'Give it "Contents: read" and "Pull requests: read".' : 'Give it the scope "Code (Read)".'}`, 403)
  }
  if (status === 404)
    return new GitError(`${name} did not find it: the repository, branch, commit or pull request does not exist, or the token cannot see it.`, 404)
  if (status === 422 || status === 400) return new GitError(`${name} could not read this: ${String(body).slice(0, 200) || 'check the commits or branch names'}`, 400)
  if (status === 429) return new GitError(`${name} rate limit reached. Try again in a few minutes.`, 429)
  return new GitError(`${name} answered ${status}. Try again later.`, 502)
}

/**
 * @param {{provider:string, headers:object, fetch?:Function, manualRedirect?:boolean, anonymous?:boolean}} options
 *   anonymous: no token is sent (a public repository)
 */
export function createHttp({ provider, headers, fetch: doFetch = globalThis.fetch, manualRedirect = false, anonymous = false }) {
  async function send(url, { accept = 'application/json', method = 'GET', body, timeout = TIMEOUT_MS } = {}) {
    let res
    try {
      res = await doFetch(url, {
        method,
        headers: { ...headers, accept, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        redirect: manualRedirect ? 'manual' : 'follow',
        signal: AbortSignal.timeout(timeout),
      })
    } catch (e) {
      const name = provider === 'azure' ? 'Azure DevOps' : 'GitHub'
      if (e?.name === 'TimeoutError') throw new GitError(`${name} did not answer in time.`, 504)
      throw new GitError(`${name} cannot be reached from the QuickDev server (${e?.cause?.code ?? e?.message ?? 'network error'}).`, 502)
    }
    // Azure DevOps answers a wrong token with a redirect to its sign-in page, or 203 with HTML
    if (res.status >= 300 && res.status < 400) throw friendlyGitError(401, provider, '', anonymous)
    if (!res.ok || res.status === 203) {
      let text = ''
      try {
        text = await res.text()
      } catch {
        /* no body */
      }
      let message = text
      try {
        const body = JSON.parse(text)
        message = body.message ?? text
        // GitHub says "Validation Failed" and puts the reason into errors
        const why = (Array.isArray(body.errors) ? body.errors : []).map((x) => (typeof x === 'string' ? x : x?.message)).filter(Boolean)
        if (why.length) message += ': ' + why.join('; ')
      } catch {
        /* not JSON */
      }
      throw friendlyGitError(res.status, provider, message, anonymous, method !== 'GET')
    }
    return res
  }

  return {
    async json(url, options) {
      const res = await send(url, options)
      const type = res.headers.get?.('content-type') ?? 'application/json'
      if (!/json/i.test(type)) throw friendlyGitError(401, provider, '', anonymous)
      return { data: await res.json(), headers: res.headers }
    },
    async text(url, options) {
      const res = await send(url, { accept: 'text/plain', ...options })
      return res.text()
    },
    /** A download (the zip of a branch): its bytes, at most MAX_ARCHIVE_BYTES. */
    async bytes(url, options) {
      const res = await send(url, { accept: 'application/zip', timeout: DOWNLOAD_TIMEOUT_MS, ...options })
      const type = res.headers.get?.('content-type') ?? ''
      // Azure DevOps answers a missing permission with its HTML sign-in page
      if (/text\/html/i.test(type)) throw friendlyGitError(401, provider, '', anonymous)
      const size = Number(res.headers.get?.('content-length') ?? 0)
      const name = provider === 'azure' ? 'Azure DevOps' : 'GitHub'
      const tooBig = () => new GitError(`The repository is larger than ${MAX_ARCHIVE_BYTES / 1024 / 1024} MB. Choose the folder of the app (Folder in the repository).`, 413)
      if (size > MAX_ARCHIVE_BYTES) throw tooBig()
      const chunks = []
      let total = 0
      try {
        for await (const chunk of res.body) {
          total += chunk.length
          if (total > MAX_ARCHIVE_BYTES) throw tooBig()
          chunks.push(chunk)
        }
      } catch (e) {
        if (e instanceof GitError) throw e
        throw new GitError(`The download from ${name} broke off (${e?.message ?? 'network error'}). Try again.`, 502)
      }
      return Buffer.concat(chunks.map((c) => Buffer.from(c)))
    },
  }
}

/** Runs `fn` over `items` with at most `limit` at a time; keeps the order. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

export const firstLine = (message) => String(message ?? '').split('\n')[0].slice(0, 300)
