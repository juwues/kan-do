/**
 * Search of `/ui` (#1153): the quick results under the field and the full results page (`?q=`). Pure, so vitest covers
 * it (tests/devtools/ui-catalog/searchModel.test.ts).
 *
 * A component matches when every word sits in its name, texts, category or area (`matchesSearch`); name hits come first,
 * then by name. A token section matches by its title or id, or when a token it lists has every word in its name
 * (`--ui-bg-muted` finds "Surfaces and colour tokens"); each section once.
 */
import { TOKEN_SECTIONS, groupOfRow, matchesSearch, searchWords } from './catalogNav'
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
  /** The matching components, ranked (the full results page lays them out by group itself). */
  rows: ManifestRow[]
  /** The matching token sections, in page order. */
  sections: { id: string, title: string }[]
}

const nameHit = (row: ManifestRow, words: string[]) => words.every(word => row.name.toLowerCase().includes(word))

/** Every match of a search text, grouped Kit / Feature parts / Tokens; `perGroup` caps the hits of each group (the quick panel shows four). */
export function searchCatalog(text: string, rows: ManifestRow[], tokens: TokenRef[], perGroup = Number.POSITIVE_INFINITY): SearchResults {
  const words = searchWords(text)
  if (words.length === 0) return { groups: [], total: 0, rows: [], sections: [] }
  const matched = rows
    .filter(row => matchesSearch(row, words))
    .sort((a, b) => Number(!nameHit(a, words)) - Number(!nameHit(b, words)) || a.name.localeCompare(b.name))
  const tokenSections = new Set(tokens.filter(token => words.every(word => token.name.toLowerCase().includes(word))).map(token => token.section))
  const sections = TOKEN_SECTIONS.filter(section => tokenSections.has(section.id)
    || words.every(word => section.title.toLowerCase().includes(word) || section.id.toLowerCase().includes(word)))

  const componentHit = (row: ManifestRow): SearchHit => ({ id: row.name, label: row.name, sub: [groupOfRow(row).title, row.description].filter(Boolean).join(' · '), query: { c: row.name } })
  const kit = matched.filter(row => row.tier === 'kit')
  const parts = matched.filter(row => row.tier === 'feature')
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
  return { groups, total: groups.reduce((sum, group) => sum + group.total, 0), rows: matched, sections }
}
