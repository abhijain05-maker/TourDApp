// Which parts of the guidelines belong to a functional specification. Guidelines are cut into chunks; for a request the
// chunks closest to it are chosen by their words (TF-IDF). This runs on the server, so it works the same with every AI.

const STOP = new Set(
  'the a an and or of to in on for is are be with as by from at that this it must should shall will can may not no if when which their its into than then there has have was were been our your you we they them all any each other such use used using'.split(' '),
)

export function splitIntoChunks(text, { size = 1500, overlap = 200 } = {}) {
  const s = String(text ?? '').trim()
  const chunks = []
  for (let start = 0; start < s.length; ) {
    let end = Math.min(start + size, s.length)
    if (end < s.length) {
      const slice = s.slice(start, end)
      const at = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('. '), slice.lastIndexOf('? '), slice.lastIndexOf('! '))
      if (at > size * 0.6) end = start + at + 1
    }
    const chunk = s.slice(start, end).trim()
    if (chunk) chunks.push(chunk)
    if (end >= s.length) break
    start = Math.max(end - overlap, start + 1)
  }
  return chunks
}

const words = (text) =>
  (String(text ?? '').toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? [])
    .filter((w) => !STOP.has(w))
    .map((w) => (w.length > 4 ? w.replace(/(?:ies|y|es|s)$/, '') : w))

const counts = (list) => {
  const m = new Map()
  for (const w of list) m.set(w, (m.get(w) ?? 0) + 1)
  return m
}

/**
 * The best chunks for a query; every guideline that was chosen gets at least one, as the user picked it on purpose.
 * @param {{guideline_ID: string, chunkNo: number, chunkText: string}[]} chunks
 */
export function closestChunks(chunks, query, limit = 12) {
  const docs = chunks.map((c) => ({ c, tf: counts(words(c.chunkText)) }))
  const df = new Map()
  for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) ?? 0) + 1)
  const idf = (w) => Math.log(1 + docs.length / df.get(w))
  const q = counts(words(query))
  const scored = docs
    .map(({ c, tf }) => {
      let dot = 0
      let norm = 0
      for (const [w, n] of tf) {
        const weight = (1 + Math.log(n)) * idf(w)
        norm += weight * weight
        if (q.has(w)) dot += weight * (1 + Math.log(q.get(w))) * idf(w)
      }
      return { ...c, score: norm ? dot / Math.sqrt(norm) : 0 }
    })
    .sort((a, b) => b.score - a.score)
  const best = new Map()
  for (const c of scored) if (!best.has(c.guideline_ID)) best.set(c.guideline_ID, c)
  const picked = new Set([...best.values()].slice(0, limit))
  for (const c of scored) {
    if (picked.size >= limit) break
    picked.add(c)
  }
  return [...picked].sort((a, b) => b.score - a.score)
}
