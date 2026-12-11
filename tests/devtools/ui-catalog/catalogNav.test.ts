// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { NavigationMenuItem } from '@nuxt/ui'
import {
  AREA_TITLES, EVERY_SCREEN, NAV_HOLDS_CURRENT, TOKEN_SECTIONS, areaTitle, routeOfPage, screensOf, filterGroups, groupOfRow, groupsOfRows, kitGroups, matchesSearch, navTree, neighbours, parseView, partGroups, searchWords, tilePreview, viewQuery,
} from '~/dev-tools/ui-catalog/catalogNav'
import { buildManifest } from '../../../scripts/ui-manifest.mjs'
import type { ManifestRow, ThemeAxis } from '~/dev-tools/ui-catalog/catalogModel'
import type { CatalogEntry } from '~/catalog/types'

// The navigation model of /ui (kd#127): pure, so the views, the sidebar and the search are covered without a browser.

const row = (name: string, over: Partial<ManifestRow> = {}): ManifestRow => ({
  name, path: `components/task/${name}.vue`, source: 'app', kind: 'component', category: 'display', tier: 'feature', area: 'task',
  description: '', usage: '', avoid: '', responsibility: [], accessibility: '', variants: [], states: [], content: [], usedBy: {}, usedIn: [], ...over,
})

const rows = [
  row('UButton', { source: 'nuxt-ui', tier: 'kit', area: 'nuxt-ui', kind: 'primitive', category: 'action', description: 'The one button of the app' }),
  row('ListRow', { tier: 'kit', area: 'ui', kind: 'compound', category: 'display' }),
  row('TopicMark', { tier: 'kit', area: 'topic', kind: 'primitive', category: 'display' }),
  row('StatsTile', { area: 'statistics', kind: 'compound' }),
  row('StatsRing', { area: 'statistics', kind: 'primitive' }),
  row('TaskForm', { area: 'task', kind: 'block', category: 'input', usage: 'The add form of the task sheet' }),
  row('Gadget', { area: 'gadgets' }),
]

describe('screensOf (#1194: where a part can be seen)', () => {
  const at = (name: string, usedIn: string[]) => row(name, { path: `components/board/${name}.vue`, usedIn })

  it('maps a page file to its route', () => {
    expect(routeOfPage('pages/tasks.vue')).toBe('/tasks')
    expect(routeOfPage('pages/settings/index.vue')).toBe('/settings')
    expect(routeOfPage('pages/index.vue')).toBe('/')
    expect(routeOfPage('pages/tasks/[id].vue')).toBe('/tasks/[id]')
  })

  it('a direct page consumer is the screen, linked', () => {
    const leaf = at('Leaf', ['pages/trash.vue'])
    expect(screensOf(leaf, [leaf])).toEqual([{ label: '/trash', to: '/trash' }])
  })

  it('walks up through components, nearest screen first, then A to Z', () => {
    const top = at('Top', ['pages/tasks.vue'])
    const mid = at('Mid', ['components/board/Top.vue', 'pages/statistics.vue'])
    const leaf = at('Leaf', ['components/board/Mid.vue'])
    expect(screensOf(leaf, [top, mid, leaf]).map(screen => screen.label)).toEqual(['/statistics', '/tasks'])
  })

  it('ends on a cycle and counts each screen once', () => {
    const a = at('A', ['components/board/B.vue', 'pages/tasks.vue'])
    const b = at('B', ['components/board/A.vue', 'pages/tasks.vue'])
    expect(screensOf(a, [a, b])).toEqual([{ label: '/tasks', to: '/tasks' }])
  })

  it('app.vue or a layout is every screen; a dynamic route is named, not linked; the catalog page is no screen', () => {
    expect(screensOf(at('Shell', ['app.vue', 'layouts/sub-page.vue']), [])).toEqual([{ label: EVERY_SCREEN }])
    expect(screensOf(at('Sheet', ['pages/tasks/[id].vue']), [])).toEqual([{ label: '/tasks/[id]' }])
    expect(screensOf(at('Kit', ['pages/ui.vue']), [])).toEqual([])
    expect(screensOf(at('Lonely', []), [])).toEqual([])
  })

  it('finds a screen for most feature parts of the real manifest', () => {
    const manifest = buildManifest() as ManifestRow[]
    const parts = manifest.filter(candidate => candidate.tier === 'feature')
    const lost = parts.filter(part => screensOf(part, manifest).length === 0).map(part => part.name)
    expect(lost.length, lost.join(', ')).toBeLessThan(parts.length / 10)
    expect(screensOf(manifest.find(candidate => candidate.name === 'BoardNotPlanned')!, manifest).map(screen => screen.label)).toContain('/tasks')
  })
})

describe('parseView and viewQuery', () => {
  it('reads the view from the address and falls back to the overview', () => {
    expect(parseView({}, rows)).toEqual({ kind: 'overview' })
    expect(parseView({ v: 'nonsense' }, rows)).toEqual({ kind: 'overview' })
    expect(parseView({ v: 'tokens' }, rows)).toEqual({ kind: 'tokens', group: undefined })
    expect(parseView({ v: 'tokens.motion' }, rows)).toEqual({ kind: 'tokens', group: 'motion' })
    expect(parseView({ v: 'kit.action' }, rows)).toEqual({ kind: 'kit', category: 'action' })
    expect(parseView({ v: 'parts.statistics' }, rows)).toEqual({ kind: 'parts', area: 'statistics' })
    expect(parseView({ v: 'all' }, rows)).toEqual({ kind: 'all' })
    expect(parseView({ v: 'gaps' }, rows)).toEqual({ kind: 'gaps' })
  })

  it('an unknown category or area shows the whole tier, an unknown component the view behind it', () => {
    expect(parseView({ v: 'kit.keyboard' }, rows)).toEqual({ kind: 'kit', category: undefined })
    expect(parseView({ v: 'parts.nowhere' }, rows)).toEqual({ kind: 'parts', area: undefined })
    expect(parseView({ c: 'Nope', v: 'kit' }, rows)).toEqual({ kind: 'kit', category: undefined })
  })

  it('a component wins over the view, and every view round-trips through its query', () => {
    expect(parseView({ c: 'UButton', v: 'tokens' }, rows)).toEqual({ kind: 'component', name: 'UButton' })
    for (const query of [{}, { v: 'tokens' }, { v: 'tokens.motion' }, { v: 'kit' }, { v: 'kit.action' }, { v: 'parts' }, { v: 'parts.statistics' }, { v: 'all' }, { v: 'gaps' }, { c: 'ListRow' }, { q: 'menu' }]) {
      expect(viewQuery(parseView(query, rows))).toEqual(query)
    }
  })
})

describe('the gaps view (#1172)', () => {
  it('keeps only the rows without a live sample, in group order, and drops the groups left empty', () => {
    const groups = [...kitGroups(rows), ...partGroups(rows)]
    const gaps = groupsOfRows(groups, new Set(['TopicMark', 'Gadget', 'StatsRing']))
    expect(gaps.map(group => [group.id, group.rows.map(r => r.name)])).toEqual([
      ['kit.display', ['TopicMark']],
      ['parts.statistics', ['StatsRing']],
      ['parts.gadgets', ['Gadget']],
    ])
    expect(groupsOfRows(groups, new Set())).toEqual([])
  })

  it('the sidebar marks the gaps view as the current place, like the search results', () => {
    type Node = NavigationMenuItem & { active?: boolean }
    const all = (items: Node[]): Node[] => items.flatMap(item => [item, ...all((item.children ?? []) as Node[])])
    const lists = navTree(rows, { kind: 'gaps' }) as Node[][]
    expect(all(lists.flat()).filter(item => item.active).map(item => item.label)).toEqual(['Without a live sample'])
  })
})

describe('the search view (#1153)', () => {
  it('`q` opens the full results; a component wins over it, it wins over `v`; a blank `q` is no search', () => {
    expect(parseView({ q: '  stats ring ' }, rows)).toEqual({ kind: 'search', query: 'stats ring' })
    expect(parseView({ q: 'menu', v: 'tokens' }, rows)).toEqual({ kind: 'search', query: 'menu' })
    expect(parseView({ q: 'menu', c: 'UButton' }, rows)).toEqual({ kind: 'component', name: 'UButton' })
    expect(parseView({ q: '   ', v: 'kit' }, rows)).toEqual({ kind: 'kit', category: undefined })
    expect(viewQuery({ kind: 'search', query: 'menu' })).toEqual({ q: 'menu' })
  })

  it('the viewport (`vp`) rides along and is not part of the view (#1152)', () => {
    expect(parseView({ c: 'UButton', vp: 'mobile' }, rows)).toEqual({ kind: 'component', name: 'UButton' })
    expect(viewQuery(parseView({ v: 'kit', vp: 'mobile' }, rows))).toEqual({ v: 'kit' })
  })
})

describe('groups', () => {
  it('the kit is grouped by category in page order, A to Z inside a group whatever the kind (#1194); feature parts stay out', () => {
    const groups = kitGroups(rows)
    expect(groups.map(group => [group.id, group.title, group.rows.map(r => r.name)])).toEqual([
      ['kit.action', 'Action', ['UButton']],
      ['kit.display', 'Display', ['ListRow', 'TopicMark']],
    ])
  })

  it('the feature parts are grouped by area: named areas in their order, an unnamed folder last under its own name', () => {
    const groups = partGroups(rows)
    expect(groups.map(group => [group.id, group.title, group.rows.map(r => r.name)])).toEqual([
      ['parts.task', 'Task', ['TaskForm']],
      ['parts.statistics', 'Statistics', ['StatsRing', 'StatsTile']],
      ['parts.gadgets', 'gadgets', ['Gadget']],
    ])
    expect(areaTitle('nav')).toBe('App bar')
  })

  it('a row knows its group and its neighbours in it', () => {
    expect(groupOfRow(rows[0]!)).toEqual({ tier: 'kit', id: 'kit.action', title: 'Action' })
    expect(groupOfRow(rows[3]!)).toEqual({ tier: 'parts', id: 'parts.statistics', title: 'Statistics' })
    expect(neighbours(rows[3]!, rows).previous?.name).toBe('StatsRing')
    expect(neighbours(rows[3]!, rows).next).toBeUndefined()
    expect(neighbours(rows[0]!, rows)).toEqual({ previous: undefined, next: undefined })
  })
})

describe('English group titles (#1150)', () => {
  it('every feature area of the real manifest has a title: no folder name shows in the chrome', () => {
    const areas = new Set((buildManifest() as ManifestRow[]).filter(r => r.tier === 'feature').map(r => r.area))
    expect([...areas].filter(area => !(area in AREA_TITLES))).toEqual([])
    expect(areaTitle('legal')).toBe('Legal')
    expect(areaTitle('overlay')).toBe('Now window')
  })
})

describe('navTree (#1150)', () => {
  type Item = NavigationMenuItem & { 'aria-current'?: string }
  const flat = (items: Item[]): Item[] => items.flatMap(item => [item, ...flat((item.children ?? []) as Item[])])
  const tree = (query: Record<string, string>) => navTree(rows, parseView(query, rows)) as Item[][]
  const find = (lists: Item[][], label: string) => flat(lists.flat()).find(item => item.label === label)!
  const current = (lists: Item[][]) => flat(lists.flat()).filter(item => item['aria-current']).map(item => [item.label, item['aria-current']])
  const open = (lists: Item[][]) => flat(lists.flat()).filter(item => item.defaultOpen).map(item => item.label)
  const holding = (lists: Item[][]) => flat(lists.flat()).filter(item => item.class === NAV_HOLDS_CURRENT).map(item => item.label)

  it('lists Overview, Tokens, Kit and Feature parts, every group with its components and count, then the one-page view on its own', () => {
    const lists = tree({})
    expect(lists[0]!.map(item => item.label)).toEqual(['Overview', 'Tokens', 'Kit', 'Feature parts'])
    expect(lists[1]!.map(item => item.label)).toEqual(['Everything on one page'])
    expect(find(lists, 'Tokens').children!.map(item => item.label)).toEqual(['All token groups', ...TOKEN_SECTIONS.map(section => section.title)])
    // a tier or group row is a disclosure button (axe refuses the library's link with a chevron inside); its `to` serves the rail's popover
    expect(['Tokens', 'Kit', 'Feature parts', 'Display'].map(label => find(lists, label).type)).toEqual(['trigger', 'trigger', 'trigger', 'trigger'])
    expect(find(lists, 'Kit').children!.map(item => [item.label, item.badge, item.children!.map((child: NavigationMenuItem) => child.label)])).toEqual([
      ['Action', 1, ['UButton']],
      ['Display', 2, ['ListRow', 'TopicMark']],
    ])
    expect(find(lists, 'UButton').to).toEqual({ path: '/ui', query: { c: 'UButton' } })
    expect(find(lists, 'Display').to).toEqual({ path: '/ui', query: { v: 'kit.display' } })
  })

  it('marks the component rows without a live sample and no other row (#1155)', () => {
    const lists = navTree(rows, parseView({}, rows), new Set(['TopicMark', 'Gadget'])) as Item[][]
    const marked = flat(lists.flat()).filter(item => (item as { noSample?: boolean }).noSample).map(item => item.label)
    expect(marked).toEqual(['TopicMark', 'Gadget'])
    expect(flat(navTree(rows, parseView({}, rows)).flat() as Item[]).some(item => (item as { noSample?: boolean }).noSample)).toBe(false)
  })

  it('the overview is the current page and opens the kit', () => {
    const lists = tree({})
    expect(current(lists)).toEqual([['Overview', 'page']])
    expect(open(lists)).toEqual(['Kit'])
  })

  it('a component page opens its branch: the component is the page, its group and tier hold it', () => {
    const kit = tree({ c: 'ListRow' })
    expect(current(kit)).toEqual([['ListRow', 'page']])
    expect(holding(kit)).toEqual(['Kit', 'Display'])
    expect(open(kit)).toEqual(['Kit', 'Display'])
    expect(find(kit, 'ListRow').active).toBe(true)
    expect(find(kit, 'Display').active).toBe(false)
    const part = tree({ c: 'StatsTile' })
    expect(current(part)).toEqual([['StatsTile', 'page']])
    expect(holding(part)).toEqual(['Feature parts', 'Statistics'])
    expect(open(part)).toEqual(['Feature parts', 'Statistics'])
  })

  it('a group view opens and marks its group; a token section, all token groups and the one-page view are pages of their own', () => {
    expect(current(tree({ v: 'kit.action' }))).toEqual([])
    expect(holding(tree({ v: 'kit.action' }))).toEqual(['Kit', 'Action'])
    expect(open(tree({ v: 'kit.action' }))).toEqual(['Kit', 'Action'])
    expect(holding(tree({ v: 'kit' }))).toEqual(['Kit'])
    expect(current(tree({ v: 'tokens.motion' }))).toEqual([['Motion', 'page']])
    expect(holding(tree({ v: 'tokens.motion' }))).toEqual(['Tokens'])
    expect(open(tree({ v: 'tokens.motion' }))).toEqual(['Tokens'])
    expect(current(tree({ v: 'tokens' }))).toEqual([['All token groups', 'page']])
    expect(current(tree({ v: 'all' }))).toEqual([['Everything on one page', 'page']])
    expect(open(tree({ v: 'all' }))).toEqual([])
  })

  it('the full search results add "Results: …" on top, the only current place; nothing else opens', () => {
    const lists = tree({ q: 'menu' })
    expect(lists[0]![0]).toMatchObject({ label: 'Results: menu', to: { path: '/ui', query: { q: 'menu' } }, active: true })
    expect(current(lists)).toEqual([['Results: menu', 'page']])
    expect(open(lists)).toEqual([])
    expect(holding(lists)).toEqual([])
    expect(flat(lists.flat()).filter(item => item.active).map(item => item.label)).toEqual(['Results: menu'])
  })
})

describe('search', () => {
  it('every word must match the name, the texts, the category title or the area', () => {
    expect(searchWords('  Task   form ')).toEqual(['task', 'form'])
    expect(matchesSearch(rows[5]!, ['task', 'sheet'])).toBe(true)
    expect(matchesSearch(rows[5]!, ['task', 'ring'])).toBe(false)
    expect(matchesSearch(rows[0]!, ['action'])).toBe(true)
    expect(matchesSearch(rows[4]!, ['statistics'])).toBe(true)
    expect(matchesSearch(rows[4]!, [])).toBe(true)
  })

  it('filters the rows of each group and drops the groups left empty', () => {
    const found = filterGroups([...kitGroups(rows), ...partGroups(rows)], ['stats'])
    expect(found.map(group => [group.id, group.rows.map(r => r.name)])).toEqual([['parts.statistics', ['StatsRing', 'StatsTile']]])
    expect(filterGroups(kitGroups(rows), [])).toEqual(kitGroups(rows))
  })
})

describe('tilePreview', () => {
  const entry = (over: Partial<CatalogEntry>): CatalogEntry => ({ component: 'X', source: 'app', alternatives: [], states: [], ...over })
  const axes: ThemeAxis[] = [
    { axis: 'color', values: [{ value: 'primary', isDefault: true }, { value: 'error', isDefault: false }] },
    { axis: 'size', values: [{ value: 'sm', isDefault: false }, { value: 'md', isDefault: true }] },
  ]

  it('a library matrix shows its default cell', () => {
    const preview = tilePreview(entry({ source: 'nuxt-ui', theme: 'button', matrix: { axes: ['color', 'size'], props: { block: false }, slot: 'Save' } }), axes)
    expect(preview).toEqual({ group: 'matrix', example: { id: 'default', props: { block: false, color: 'primary', size: 'md' }, slot: 'Save' } })
  })

  it('an app component shows its first variant, else its first state, else its first content case (#1197)', () => {
    expect(tilePreview(entry({ variants: [{ id: 'a' }, { id: 'b' }], states: [{ id: 's', state: 'focus' }] }), [])).toEqual({ group: 'variant', example: { id: 'a' } })
    expect(tilePreview(entry({ states: [{ id: 's', state: 'focus' }], content: [{ id: 'c', case: 'empty' }] }), [])).toEqual({ group: 'state', example: { id: 's', state: 'focus' } })
    expect(tilePreview(entry({ content: [{ id: 'c', case: 'empty' }] }), [])).toEqual({ group: 'content', example: { id: 'c', case: 'empty' } })
  })

  it('nothing for a component without an entry or without samples', () => {
    expect(tilePreview(undefined, [])).toBeUndefined()
    expect(tilePreview(entry({ sampleNote: 'a whole page' }), [])).toBeUndefined()
  })

  it('an overlay on a stage shows its first example, never a kind word (#1154, D1 "3B")', () => {
    expect(tilePreview(entry({ stage: 'window', variants: [{ id: 'sm' }, { id: 'md' }] }), [])).toEqual({ group: 'variant', example: { id: 'sm' } })
  })
})

describe('TOKEN_SECTIONS', () => {
  it('names each section once', () => {
    const ids = TOKEN_SECTIONS.map(section => section.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toEqual(expect.arrayContaining(['roles', 'palettes', 'colors', 'typography', 'zIndex', 'motion', 'components']))
  })
})
