// The files of a Git repository (the zip of a commit) as project files: the same rules as an upload (shared/workspace-rules.mjs:
// no node_modules, build output or secrets), text as text, images and other binary files as base64. Optionally only one
// folder of the repository (a repository with several apps), whose path is then cut off.
import { unzipSync } from 'fflate'
import { exclusionReason, isBinaryPath } from '../../../shared/workspace-rules.mjs'
import { LIMITS, InputError } from './sources.js'

const decoder = new TextDecoder('utf-8', { fatal: false })

/** "apps/sales/" from what the user typed (" /apps\\sales "), "" for the whole repository. */
export function normalizeFolder(folder) {
  const f = String(folder ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
  if (!f) return ''
  if (f.split('/').some((s) => s === '..' || s === '.' || !s)) throw new InputError(`"${folder}" is not a folder of the repository`)
  return f + '/'
}

/**
 * @param {Uint8Array} zip the archive of the repository
 * @param {{topFolder?: boolean, folder?: string}} [o] topFolder: every entry lies in one folder that is cut off (GitHub)
 * @returns {{files: Array<{path, content, binary}>, ignored: number, tooLarge: string[], folderFound: boolean}}
 */
export function filesFromZip(zip, { topFolder = false, folder = '' } = {}) {
  const inner = normalizeFolder(folder)
  const ignoredDirs = new Set()
  let ignored = 0
  const tooLarge = []
  let folderFound = !inner
  const relative = (name) => {
    let p = String(name).replace(/\\/g, '/')
    if (topFolder) p = p.slice(p.indexOf('/') + 1)
    if (inner) {
      if (!p.startsWith(inner)) return null
      folderFound = true
      p = p.slice(inner.length)
    }
    return p
  }
  let entries
  try {
    entries = unzipSync(zip, {
      // decide before anything is unpacked: left-out folders and big files cost nothing
      filter: (f) => {
        if (f.name.endsWith('/')) return false
        const p = relative(f.name)
        if (!p) return false
        if (exclusionReason(p)) {
          ignored++
          ignoredDirs.add(p.split('/')[0])
          return false
        }
        if (f.originalSize > LIMITS.binaryBytes) {
          tooLarge.push(p)
          return false
        }
        return true
      },
    })
  } catch (e) {
    throw new InputError(`The download is not a readable zip (${e.message})`)
  }
  const files = []
  for (const [name, bytes] of Object.entries(entries)) {
    const path = relative(name)
    if (!path) continue
    let binary = isBinaryPath(path)
    let content
    if (!binary) {
      content = decoder.decode(bytes)
      // a text name with bytes that are not text (a .dat, a font without extension)
      if (content.includes('\u0000')) binary = true
    }
    if (binary) content = Buffer.from(bytes).toString('base64')
    files.push({ path, content, binary })
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  if (files.length > LIMITS.files) throw new InputError(`The repository has ${files.length} files to import; the limit is ${LIMITS.files}. Choose the folder of the app (Folder in the repository).`)
  return { files, ignored, tooLarge, folderFound }
}
