// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { searchCatalog, type TokenRef } from '~/dev-tools/ui-catalog/searchModel'
import type { ManifestRow } from '~/dev-tools/ui-catalog/catalogModel'

// The search of /ui (#1153): the quick panel (four per group) and the full results page share one pure model.

const row = (name: string, over: Partial<ManifestRow> = {}): ManifestRow => ({
  name, path: `components/task/${name}.vue`, source: 'app', kind: 'component', category: 'display', tier: 'feature', area: 'task',
  description: '', usage: '', avoid: '', responsibility: [], accessibility: '', variants: [], states: [], content: [], usedBy: {}, usedIn: [], ...over,
})

const rows = [
  row('UDropdownMenu', { source: 'nuxt-ui', tier: 'kit', area: 'nuxt-ui', category: 'overlay', description: 'A menu of actions' }),
  row('UContextMenu', { source: 'nuxt-ui', tier: 'kit', area: 'nuxt-ui', category: 'overlay', description: 'Right-click menu' }),
  row('UButton', { source: 'nuxt-ui', tier: 'kit', area: 'nuxt-ui', category: 'action', description: 'Opens a menu or saves' }),
  row('MorePanel', { area: 'nav', description: 'The Mehr menu of the app bar' }),
  row('MenuA', { tier: 'kit', area: 'ui' }),
  row('MenuB', { tier: 'kit', area: 'ui' }),
  row('MenuC', { tier: 'kit', area: 'ui' }),
]
const tokens: TokenRef[] = [
  { name: '--ui-bg-muted', section: 'colors' },
  { name: '--ui-bg', section: 'colors' },
  { name: '--duration-fast', section: 'motion' },
  { name: '--color-custom-forest-500', section: 'palettes' },
]

describe('searchCatalog', () => {
  it('nothing for an empty text', () => {
    expect(searchCatalog('   ', rows, tokens)).toEqual({ groups: [], total: 0, rows: [], sections: [] })
  })

  it('groups Kit, Feature parts, Tokens; name hits first, then by name; the cap keeps the total', () => {
    const quick = searchCatalog('menu', rows, tokens, 4)
    expect(quick.groups.map(group => [group.id, group.total, group.hits.map(hit => hit.label)])).toEqual([
      // five kit names hold "menu" (the cap shows four of them, by name), UButton only mentions it
      ['kit', 6, ['MenuA', 'MenuB', 'MenuC', 'UContextMenu']],
      ['parts', 1, ['MorePanel']],
    ])
    expect(quick.total).toBe(7)
    expect(searchCatalog('menu', rows, tokens).groups[0]!.hits.map(hit => hit.label)).toEqual(['MenuA', 'MenuB', 'MenuC', 'UContextMenu', 'UDropdownMenu', 'UButton'])
  })

  it('a hit carries its group, its description and its address', () => {
    const [hit] = searchCatalog('dropdown', rows, tokens).groups[0]!.hits
    expect(hit).toEqual({ id: 'UDropdownMenu', label: 'UDropdownMenu', sub: 'Overlay · A menu of actions', query: { c: 'UDropdownMenu' } })
  })

  it('a token name finds its section once; a section title or id finds it too', () => {
    const byName = searchCatalog('--ui-bg', rows, tokens)
    expect(byName.sections.map(section => section.id)).toEqual(['colors'])
    expect(byName.groups).toEqual([{ id: 'tokens', label: 'Tokens', total: 1, hits: [{ id: 'tokens.colors', label: 'Surfaces and colour tokens', sub: 'Token group', query: { v: 'tokens.colors' } }] }])
    expect(searchCatalog('ui-bg-muted', rows, tokens).sections.map(section => section.id)).toEqual(['colors'])
    expect(searchCatalog('forest', rows, tokens).sections.map(section => section.id)).toEqual(['palettes'])
    expect(searchCatalog('motion', rows, tokens).sections.map(section => section.id)).toEqual(['motion'])
    expect(searchCatalog('z-index', rows, tokens).sections.map(section => section.id)).toEqual(['zIndex'])
  })

  it('no match: no groups and a total of zero', () => {
    const none = searchCatalog('zzzz', rows, tokens, 4)
    expect(none.groups).toEqual([])
    expect(none.total).toBe(0)
  })
})
