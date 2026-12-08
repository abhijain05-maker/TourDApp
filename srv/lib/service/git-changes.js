// What a project has that its Git repository does not have yet. No network and no database here: the rows of the
// workspace (Sources) are compared with the file lists (trees) of two commits:
//   base : the commit the project's files were pulled from
//   head : the commit the branch points to now
// A file counts as changed when its content is not what Git has, so a file that was "accepted" in the workspace (it left
// the list of changes there) is still found. Both sides changed the same file: a conflict.
import { createHash } from 'node:crypto'
import { statusOf, baseOf } from './workspace.js'

const BOM = '﻿'
const toLf = (s) => s.replace(/\r\n/g, '\n')
const toCrlf = (s) => toLf(s).replace(/\n/g, '\r\n')

/** The id Git gives a file with these bytes. */
export function blobId(bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes), 'utf8')
  return createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex')
}

/**
 * Is this content what Git has under that id? A text is compared with both kinds of line ends and with a byte order
 * mark too: reading drops the mark, and .gitattributes may change the line ends of a download.
 */
export function sameAsBlob(content, binary, id) {
  if (!id || content == null) return false
  if (binary) return blobId(Buffer.from(content, 'base64')) === id
  const texts = new Set([content, toLf(content), toCrlf(content)])
  for (const t of texts) if (blobId(t) === id || blobId(BOM + t) === id) return true
  return false
}

/** Rows that may differ from Git, found without reading their content. syncedAt null: the files never came from Git. */
export function candidates(rows, syncedAt) {
  const since = syncedAt ? new Date(syncedAt).getTime() : null
  return rows.filter((r) => statusOf(r) !== 'unchanged' || (since !== null && new Date(r.modifiedAt ?? 0).getTime() > since))
}

/**
 * @param {Array} rows candidates with content, base, binary, hash, baseHash, deleted, path
 * @param {{base: Map|null, head: Map, folder?: string}} o the trees; base null: unknown (the files were uploaded)
 * @returns {Array<{path, repoPath, status: 'added'|'modified'|'deleted', conflict: boolean, row}>} sorted by path
 */
export function changesAgainst(rows, { base, head, folder = '' }) {
  const prefix = folder ? folder.replace(/\/+$/, '') + '/' : ''
  const out = []
  for (const r of rows) {
    const repoPath = prefix + r.path
    const now = head.get(repoPath)
    const was = base ? base.get(repoPath) : undefined
    if (r.deleted) {
      if (!now) continue // Git does not have it either
      // removed here, changed there
      const conflict = base ? was?.id !== now.id : !sameAsBlob(baseOf(r), r.binary, now.id)
      out.push({ path: r.path, repoPath, status: 'deleted', conflict, row: r })
      continue
    }
    if (now && sameAsBlob(r.content, r.binary, now.id)) continue // Git has it already
    if (was && sameAsBlob(r.content, r.binary, was.id)) continue // not changed here: Git only has something newer
    const conflict = base ? (was?.id ?? null) !== (now?.id ?? null) : !!now && !sameAsBlob(baseOf(r), r.binary, now.id)
    out.push({ path: r.path, repoPath, status: now ? 'modified' : 'added', conflict, row: r })
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

export class NotUtf8Error extends Error {}

/**
 * The bytes to commit: the new content with the line ends and the byte order mark of the file in Git, so the commit shows
 * only the lines that changed. A file that is not UTF-8 in Git cannot be written back without damage: NotUtf8Error.
 */
export function encodeLike(content, binary, original) {
  if (binary) return Buffer.from(content, 'base64')
  if (!original) return Buffer.from(content, 'utf8')
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(original)
  } catch {
    throw new NotUtf8Error('not UTF-8')
  }
  const bom = text.startsWith(BOM)
  const crlf = (text.match(/\r\n/g) ?? []).length
  const lf = (text.match(/\n/g) ?? []).length - crlf
  let out = content.startsWith(BOM) ? content.slice(1) : content
  if (crlf && !lf) out = toCrlf(out)
  else if (lf && !crlf) out = toLf(out)
  return Buffer.from((bom ? BOM : '') + out, 'utf8')
}

/** Why a branch name is not allowed (the rules of Git, short), or null. */
export function branchProblem(name) {
  const n = String(name ?? '')
  if (!n.trim()) return 'Enter the name of the branch'
  if (n.length > 200) return 'The name of the branch is too long'
  if (/[\s~^:?*[\\\u0000-\u001f\u007f]|\.\.|@\{|\/\/|^[-/.]|[/.]$|\.lock$|\/\.|^@$/.test(n)) return `"${n}" is not a valid branch name: use letters, digits, "-" and "/", for example feature/guided-tour`
  return null
}
