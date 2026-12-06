// File patterns as people write them in .gitignore-like lists: "**" any folders, "*" any characters but "/",
// "?" one character, "{a,b}" alternatives. A pattern without "/" matches the file name in any folder.

const cache = new Map()

export function globToRegExp(pattern) {
  let p = String(pattern).trim().replace(/\\/g, '/')
  if (!p) return null
  if (cache.has(p)) return cache.get(p)
  const anyFolder = !p.includes('/')
  if (p.startsWith('/')) p = p.slice(1)
  let re = ''
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === '*') {
      if (p[i + 1] === '*') {
        // "**/" = zero or more folders; "**" at the end = anything
        if (p[i + 2] === '/') {
          re += '(?:.*/)?'
          i += 2
        } else {
          re += '.*'
          i += 1
        }
      } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else if (c === '{') {
      const end = p.indexOf('}', i)
      if (end < 0) re += '\\{'
      else {
        re += '(?:' + p.slice(i + 1, end).split(',').map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('|') + ')'
        i = end
      }
    } else if ('.+^$()|[]\\'.includes(c)) re += '\\' + c
    else re += c
  }
  const out = new RegExp('^' + (anyFolder ? '(?:.*/)?' : '') + re + '$', 'i')
  cache.set(p, out)
  return out
}

/** @param {string} path @param {string[]|string} patterns comma separated or a list */
export function matchesAny(path, patterns) {
  const list = Array.isArray(patterns) ? patterns : String(patterns ?? '').split(',')
  const file = String(path).replace(/\\/g, '/').replace(/^\/+/, '')
  return list.some((p) => {
    const re = globToRegExp(p)
    return re ? re.test(file) : false
  })
}

/** A rule applies to a file when it names no patterns, or one of them matches. */
export function ruleApplies(rule, path) {
  const patterns = String(rule.appliesTo ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return !patterns.length || matchesAny(path, patterns)
}
