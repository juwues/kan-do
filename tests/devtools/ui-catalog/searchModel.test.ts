// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { searchCatalog, type TokenRef } from '~/dev-tools/ui-catalog/searchModel'
import type { ManifestRow } from '~/dev-tools/ui-catalog/catalogModel'
import { findEntries, queryWords } from '../../../scripts/ui-search.mjs'
import { buildManifest } from '../../../scripts/ui-manifest.mjs'

// The search of /ui (#1153): the quick panel (four per group) and the full results page share one pure model; components are ranked by the scoring of `ui:find` (#1192).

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
    expect(searchCatalog('   ', rows, tokens)).toEqual({ groups: [], total: 0, rows: [], tiers: { kit: [], parts: [] }, sections: [] })
  })

  it('groups Kit, Feature parts, Tokens; best score first, ties by name; the cap keeps the total', () => {
    const quick = searchCatalog('menu', rows, tokens, 4)
    expect(quick.groups.map(group => [group.id, group.total, group.hits.map(hit => hit.label)])).toEqual([
      // name and description hit (UContextMenu, UDropdownMenu) before the bare names (MenuA..C, by name); UButton only mentions it
      ['kit', 6, ['UContextMenu', 'UDropdownMenu', 'MenuA', 'MenuB']],
      ['parts', 1, ['MorePanel']],
    ])
    expect(quick.total).toBe(7)
    expect(searchCatalog('menu', rows, tokens).groups[0]!.hits.map(hit => hit.label)).toEqual(['UContextMenu', 'UDropdownMenu', 'MenuA', 'MenuB', 'MenuC', 'UButton'])
  })

  it('a task phrase finds components by their texts: any word counts, the stop words do not', () => {
    const phrase = [
      row('ConfirmSheet', { tier: 'kit', description: 'Ask before a destructive action runs' }),
      row('StatusNotice', { tier: 'kit', description: 'A one-line notice', avoid: 'Not for confirmation of a destructive action' }),
      row('PointerNav', { tier: 'kit', description: 'Top navigation' }),
    ]
    const found = searchCatalog('confirm a destructive action', phrase, [])
    expect(found.rows.map(r => r.name)).toEqual(['ConfirmSheet', 'StatusNotice'])
    // "a" and "the" are no words: a text of only stop words matches nothing
    expect(searchCatalog('a the of', phrase, []).total).toBe(0)
  })

  it('a word only matches the start of a word: "date" does not find "update"', () => {
    const dates = [
      row('UpdateDialog', { description: 'Shows an update of the app' }),
      row('Calendar', { description: 'Pick a date' }),
    ]
    expect(searchCatalog('date', dates, []).rows.map(r => r.name)).toEqual(['Calendar'])
  })

  it('a name and a text hit outrank two text hits, ChoiceChip no longer leads; both tiers keep the rank; the tiers list the same rows', () => {
    const ranked = [
      row('ChoiceChip', { tier: 'kit', description: 'A button-like chip', usage: 'Use instead of a button when choosing' }),
      row('UButton', { tier: 'kit', description: 'The one button' }),
      row('ButtonGhost', { description: 'A ghost' }),
    ]
    const found = searchCatalog('button', ranked, [])
    expect(found.rows.map(r => r.name)).toEqual(['UButton', 'ChoiceChip', 'ButtonGhost'])
    expect(found.tiers.kit[0]!.name).toBe('UButton')
    expect(found.tiers.kit.map(r => r.name)).toEqual(found.rows.filter(r => r.tier === 'kit').map(r => r.name))
    expect(found.tiers.parts.map(r => r.name)).toEqual(['ButtonGhost'])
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

  it('a token name finds its section without flooding the components (the words of a --token are no task words)', () => {
    const chatty = [row('UiChip', { tier: 'kit', description: 'The ui bg of a muted chip' }), row('MutedNote', { description: 'A muted note' })]
    const found = searchCatalog('--ui-bg-muted', chatty, tokens)
    expect(found.rows).toEqual([])
    expect(found.groups.map(group => group.id)).toEqual(['tokens'])
    // the same name without the dashes in front, and a token word of one letter
    expect(searchCatalog('ui-bg-muted', chatty, tokens).rows).toEqual([])
    expect(searchCatalog('ui-bg-muted', chatty, tokens).sections.map(section => section.id)).toEqual(['colors'])
    expect(searchCatalog('--duration-fast', chatty, tokens).sections.map(section => section.id)).toEqual(['motion'])
    // a word of a task text next to a token still ranks components
    expect(searchCatalog('muted --ui-bg', chatty, tokens).rows.map(r => r.name)).toEqual(['MutedNote', 'UiChip'])
  })

  it('stop words and single letters are no words for the tokens either: "a" and "the of" match nothing', () => {
    expect(searchCatalog('a', rows, tokens).total).toBe(0)
    expect(searchCatalog('the of', rows, tokens).total).toBe(0)
    expect(searchCatalog('--x', rows, [{ name: '--x-gap', section: 'zIndex' }]).sections.map(section => section.id)).toEqual(['zIndex'])
    expect(searchCatalog('z-index', rows, tokens).sections.map(section => section.id)).toEqual(['zIndex'])
  })

  it('no match: no groups and a total of zero', () => {
    const none = searchCatalog('zzzz', rows, tokens, 4)
    expect(none.groups).toEqual([])
    expect(none.total).toBe(0)
  })
})

describe('the catalog ranks like ui:find (#1192)', () => {
  const manifest = buildManifest()
  const catalogRows = manifest as unknown as ManifestRow[]
  const queries = ['confirm a destructive action', 'date', 'button', 'task sheet', 'the']

  it.each(queries)('"%s": the same components in the same order', (query) => {
    const cli = findEntries(manifest, queryWords(query)).map(found => String(found.entry.name))
    expect(searchCatalog(query, catalogRows, []).rows.map(r => r.name)).toEqual(cli)
  })

  it('the task phrase finds what ui:find finds; UButton leads a search for "button"', () => {
    const phrase = searchCatalog('confirm a destructive action', catalogRows, []).rows.map(r => r.name)
    expect(phrase).toEqual(expect.arrayContaining(['UAlert', 'UContextMenu', 'UDropdownMenu', 'DataRestoreModal']))
    expect(searchCatalog('button', catalogRows, []).tiers.kit[0]!.name).toBe('UButton')
  })

  it('"date" finds no component only because a word contains it', () => {
    const names = searchCatalog('date', catalogRows, []).rows.map(r => r.name)
    // LegalLinks stays: its text says "Datenschutz", a word that starts with "date"
    for (const name of ['UpdateDialog', 'WhatsNewDialog']) expect(names).not.toContain(name)
  })
})
