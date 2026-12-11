/**
 * Search of `/ui` (#1153): the quick results under the field and the full results page (`?q=`). Pure, so vitest covers
 * it (tests/devtools/ui-catalog/searchModel.test.ts).
 *
 * Components are ranked by the scoring of `npm run ui:find` (`scripts/ui-search.mjs`, #1192): any word counts, a word
 * only has to start a word of the name, description, usage or avoid text, the best score comes first, ties by name;
 * the words of a token name (`--ui-bg-muted`, `z-index`) are left out of that ranking.
 * A token section matches by its title or id, or when a token it lists has every word in its name (`--ui-bg-muted`
 * finds "Surfaces and colour tokens"); each section once.
 */
import { findEntries, queryWords } from '../../scripts/ui-search.mjs'
import { TOKEN_SECTIONS, groupOfRow, searchWords } from './catalogNav'
import type { ManifestRow } from './catalogModel'

/** A token name and the Tokens section that lists it (`colors`, `palettes`, `motion`, …). */
export interface TokenRef {
  name: string
  section: string
}

export interface SearchHit {
  /** Unique within one result list: the component name or `tokens.<section>`. */
  id: string
  label: string
  /** One line under the label: the group and the description, or what kind of token section it is. */
  sub: string
  /** The address of the hit. */
  query: Record<string, string>
}

export interface SearchGroup {
  id: 'kit' | 'parts' | 'tokens'
  label: string
  hits: SearchHit[]
  /** Every match of the group, also those the cap left out. */
  total: number
}

export interface SearchResults {
  groups: SearchGroup[]
  total: number
  /** The matching components, best first. */
  rows: ManifestRow[]
  /** The same components by tier, each still best first: the groups the quick panel and the results page show. */
  tiers: { kit: ManifestRow[], parts: ManifestRow[] }
  /** The matching token sections, in page order. */
  sections: { id: string, title: string }[]
}

/** Every match of a search text, grouped Kit / Feature parts / Tokens; `perGroup` caps the hits of each group (the quick panel shows four). */
export function searchCatalog(text: string, rows: ManifestRow[], tokens: TokenRef[], perGroup = Number.POSITIVE_INFINITY): SearchResults {
  // a word that is no query word (a stop word, one letter) is none for the tokens either, except a `--token` word;
  // the words of a token name (`--ui-bg-muted`, `ui-bg-muted`, `z-index`) find its section and are no task words,
  // so they stay out of the component ranking
  const isTokenWord = (word: string) => word.startsWith('--') || (word.includes('-') && tokens.some(token => token.name.toLowerCase().includes(word)))
  const words = searchWords(text).filter(word => word.startsWith('--') || queryWords(word).length > 0)
  if (words.length === 0) return { groups: [], total: 0, rows: [], tiers: { kit: [], parts: [] }, sections: [] }
  const matched = findEntries(rows, queryWords(words.filter(word => !isTokenWord(word)).join(' '))).map(found => found.entry)
  const tokenSections = new Set(tokens.filter(token => words.every(word => token.name.toLowerCase().includes(word))).map(token => token.section))
  const sections = TOKEN_SECTIONS.filter(section => tokenSections.has(section.id)
    || words.every(word => section.title.toLowerCase().includes(word) || section.id.toLowerCase().includes(word)))

  const componentHit = (row: ManifestRow): SearchHit => ({ id: row.name, label: row.name, sub: [groupOfRow(row).title, row.description].filter(Boolean).join(' · '), query: { c: row.name } })
  const kit = matched.filter(row => row.tier === 'kit')
  const parts = matched.filter(row => row.tier === 'feature')
  const tiers = { kit, parts }
  const groups: SearchGroup[] = [
    { id: 'kit' as const, label: 'Kit', hits: kit.slice(0, perGroup).map(componentHit), total: kit.length },
    { id: 'parts' as const, label: 'Feature parts', hits: parts.slice(0, perGroup).map(componentHit), total: parts.length },
    {
      id: 'tokens' as const,
      label: 'Tokens',
      hits: sections.slice(0, perGroup).map(section => ({ id: `tokens.${section.id}`, label: section.title, sub: 'Token group', query: { v: `tokens.${section.id}` } })),
      total: sections.length,
    },
  ].filter(group => group.total > 0)
  return { groups, total: groups.reduce((sum, group) => sum + group.total, 0), rows: matched, tiers, sections }
}
