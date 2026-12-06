// Reads a repository address as people copy it (browser address, clone URL over HTTPS or SSH) and says which
// provider it is and where its REST API lives. Only known hosts are accepted, so the server cannot be pointed at
// other addresses; a company host (GitHub Enterprise, Azure DevOps Server) is added with REVIEW_GIT_HOSTS.

export class RepoUrlError extends Error {}

const clean = (s) => decodeURIComponent(String(s ?? '').trim())

export function extraHosts(env = process.env) {
  return String(env.REVIEW_GIT_HOSTS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

export function hostAllowed(host, env = process.env) {
  const h = String(host).toLowerCase()
  return h === 'github.com' || h === 'dev.azure.com' || h.endsWith('.visualstudio.com') || extraHosts(env).includes(h)
}

/**
 * @param {string} input
 * @param {{provider?: 'github'|'azure', env?: object}} [options]
 * @returns {{provider:'github'|'azure', host:string, apiBase:string, owner:string, space:string|null, repo:string, webUrl:string}}
 */
export function parseRepoUrl(input, { provider, env = process.env } = {}) {
  let text = String(input ?? '').trim()
  if (!text) throw new RepoUrlError('Paste the address of the repository')

  // SSH forms: git@github.com:owner/repo.git, git@ssh.dev.azure.com:v3/org/project/repo
  let m = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+)$/i.exec(text)
  if (m) {
    const host = m[1].toLowerCase()
    const path = m[2].replace(/\.git$/i, '')
    if (host === 'ssh.dev.azure.com') {
      const [, org, project, repo] = path.split('/')
      if (!org || !project || !repo) throw new RepoUrlError('This SSH address of Azure DevOps is not complete')
      text = `https://dev.azure.com/${org}/${project}/_git/${repo}`
    } else if (host.startsWith('vs-ssh.visualstudio.com')) {
      const [, org, project, repo] = path.split('/')
      text = `https://${org}.visualstudio.com/${project}/_git/${repo}`
    } else text = `https://${host}/${path}`
  }
  if (!/^https?:\/\//i.test(text)) text = 'https://' + text

  let url
  try {
    url = new URL(text)
  } catch {
    throw new RepoUrlError('This is not a repository address')
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && extraHosts(env).includes(url.hostname.toLowerCase())))
    throw new RepoUrlError('Use an https:// address')
  const host = url.hostname.toLowerCase()
  if (!hostAllowed(host, env))
    throw new RepoUrlError(`${host} is not a known Git host. GitHub, dev.azure.com and *.visualstudio.com work; a company server is added with REVIEW_GIT_HOSTS.`)
  const parts = url.pathname.split('/').filter(Boolean).map(clean)
  const gitAt = parts.indexOf('_git')

  // Azure DevOps (cloud or server): .../<project>/_git/<repo>
  // the provider the user chose only decides for a company host; github.com and dev.azure.com say it themselves
  if (gitAt > 0 || (provider === 'azure' && host !== 'github.com') || host === 'dev.azure.com' || host.endsWith('.visualstudio.com')) {
    if (gitAt < 1 || !parts[gitAt + 1])
      throw new RepoUrlError('An Azure DevOps address looks like https://dev.azure.com/<organisation>/<project>/_git/<repository>')
    const repo = parts[gitAt + 1].replace(/\.git$/i, '')
    const space = parts[gitAt - 1]
    const before = parts.slice(0, gitAt - 1) // dev.azure.com: [org]; visualstudio.com: []; server: [tfs, Collection]
    let owner
    if (host === 'dev.azure.com') {
      if (!before.length) throw new RepoUrlError('The organisation is missing from the address')
      owner = before[0]
    } else if (host.endsWith('.visualstudio.com')) owner = host.split('.')[0]
    else owner = before.join('/') || host
    const root = `${url.protocol}//${url.host}`
    const apiBase = host.endsWith('.visualstudio.com') ? root : `${root}/${before.map(encodeURIComponent).join('/')}`
    return {
      provider: 'azure',
      host,
      apiBase,
      owner,
      space,
      repo,
      webUrl: `${apiBase}/${encodeURIComponent(space)}/_git/${encodeURIComponent(repo)}`,
    }
  }

  // GitHub (or GitHub Enterprise): /<owner>/<repo>[.git][/anything]
  if (parts.length < 2) throw new RepoUrlError('A GitHub address looks like https://github.com/<owner>/<repository>')
  const owner = parts[0]
  const repo = parts[1].replace(/\.git$/i, '')
  const apiBase = host === 'github.com' ? 'https://api.github.com' : `${url.protocol}//${url.host}/api/v3`
  return { provider: 'github', host, apiBase, owner, space: null, repo, webUrl: `${url.protocol}//${url.host}/${owner}/${repo}` }
}
