/**
 * The scoring of the UI kit search (#79, #1192): `npm run ui:find` (scripts/ui-find.mjs) and the `/ui` catalog search
 * (dev-tools/ui-catalog/searchModel.ts) rank components with this one module, so the same words give the same order.
 *
 * A component scores by how many query words start a word of its `name`, `description`, `usage` or `avoid`
 * (`usage` and `description` weigh more than `avoid`: an `avoid` hit often says what the component is NOT for).
 * Any word counts, the best score comes first, ties by name. Pure: no Node API, the catalog page imports it.
 */

export const WEIGHTS = { name: 4, description: 3, usage: 3, avoid: 1 }
const STOP = new Set(['a', 'an', 'the', 'of', 'to', 'for', 'and', 'or', 'in', 'on', 'with', 'is', 'it'])

const tokens = (/** @type {unknown} */ text) => String(text ?? '').toLowerCase().match(/[a-zà-ÿ0-9]+/g) ?? []

/**
 * Query words: lowercased, stop words dropped, words under 2 characters dropped.
 * @param {string} query
 */
export function queryWords(query) {
  return tokens(query).filter(w => w.length > 1 && !STOP.has(w))
}

/**
 * @template {Record<string, any>} T
 * @param {T[]} manifest
 * @param {string[]} words
 * @returns {Array<{ entry: T, score: number, hits: string[] }>} best first, score 0 dropped
 */
export function findEntries(manifest, words) {
  return manifest
    .map((entry) => {
      const fields = Object.fromEntries(Object.keys(WEIGHTS).map(f => [f, tokens(entry[f] ?? '')]))
      // camelCase names ("ConfirmDialog") also match their parts
      fields.name.push(...(String(entry.name).match(/[A-Z][a-z0-9]+/g) ?? []).map(p => p.toLowerCase()))
      let score = 0
      /** @type {string[]} */
      const hits = []
      for (const word of words) {
        const stem = word.length > 6 ? word.slice(0, -2) : word
        for (const [field, weight] of Object.entries(WEIGHTS)) {
          if (fields[field].some(t => t.startsWith(stem))) {
            score += weight
            if (field !== 'avoid') hits.push(word)
          }
        }
      }
      return { entry, score, hits: [...new Set(hits)] }
    })
    .filter(r => r.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
}
