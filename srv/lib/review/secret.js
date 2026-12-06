// Encrypts the Git tokens before they are stored (AES-256-GCM). The key comes from REVIEW_SECRET_KEY; on a local
// machine without it, a random key is created once in .quickreview.key (git-ignored). A deployment must set the variable.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const KEY_FILE = '.quickreview.key'
let cached = null

export function secretKey(env = process.env, { file = KEY_FILE, production = env.NODE_ENV === 'production' } = {}) {
  if (env.REVIEW_SECRET_KEY) return createHash('sha256').update(env.REVIEW_SECRET_KEY).digest()
  if (cached) return cached
  if (production) throw new Error('REVIEW_SECRET_KEY is not set: QuickReview cannot store Git tokens')
  let raw = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
  if (!raw) {
    raw = randomBytes(32).toString('base64')
    writeFileSync(file, raw + '\n', { mode: 0o600 })
  }
  cached = createHash('sha256').update(raw).digest()
  return cached
}

/** "v1.<iv>.<tag>.<data>", all base64url. */
export function encrypt(plain, key = secretKey()) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()])
  return ['v1', iv, cipher.getAuthTag(), data].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.')
}

export function decrypt(token, key = secretKey()) {
  const [v, iv, tag, data] = String(token ?? '').split('.')
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('The stored token cannot be read: enter it again')
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    throw new Error('The stored token cannot be read (was REVIEW_SECRET_KEY changed?): enter it again')
  }
}

export const hint = (token) => {
  const t = String(token ?? '').trim()
  return t.length >= 8 ? t.slice(-4) : ''
}
