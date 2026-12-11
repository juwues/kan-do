/**
 * Pure navigation model of `/ui` (kd#127): which view the address names, what the sidebar lists, how the overview groups
 * and filters the components and which sample stands for a component on its tile. Nothing here touches the DOM or
 * Nuxt, so vitest covers it directly (tests/devtools/ui-catalog/catalogNav.test.ts).
 *
 * The page is one route. `?v=` names the view (`tokens`, `tokens.<group>`, `kit`, `kit.<category>`, `parts`,
 * `parts.<area>`, `all`, `gaps` (the rows without a live sample, #1172)), `?c=<Name>` opens one component, `?q=` opens the full search results (#1153). No `v` is the
 * overview. `?vp=mobile` (the sample viewport, #1152) rides along on every view and is not part of it.
 */
import type { NavigationMenuItem } from '@nuxt/ui'
import type { CatalogCategory, CatalogEntry, CatalogExample } from '~/catalog/types'
import { CATEGORY_TITLES, byName, type ManifestRow, type ThemeAxis } from './catalogModel'

export type CatalogView
  = | { kind: 'overview' }
    | { kind: 'tokens', group?: string }
    | { kind: 'kit', category?: CatalogCategory }
    | { kind: 'parts', area?: string }
    | { kind: 'all' }
    | { kind: 'gaps' }
    | { kind: 'component', name: string }
    | { kind: 'search', query: string }

type Query = Record<string, unknown>
const text = (value: unknown) => (typeof value === 'string' ? value : '')

/** The view an address names. An unknown component, category or area falls back to the nearest thing that exists; a component wins over a search, a search over `v`. */
export function parseView(query: Query, rows: ManifestRow[]): CatalogView {
  const name = text(query.c)
  if (name && rows.some(row => row.name === name)) return { kind: 'component', name }
  const search = text(query.q).trim()
  if (search) return { kind: 'search', query: search }
  const [head, tail] = text(query.v).split('.', 2)
  if (head === 'tokens') return { kind: 'tokens', group: tail || undefined }
  if (head === 'all') return { kind: 'all' }
  if (head === 'gaps') return { kind: 'gaps' }
  if (head === 'kit') {
    return { kind: 'kit', category: tail && tail in CATEGORY_TITLES ? (tail as CatalogCategory) : undefined }
  }
  if (head === 'parts') {
    return { kind: 'parts', area: tail && rows.some(row => row.tier === 'feature' && row.area === tail) ? tail : undefined }
  }
  return { kind: 'overview' }
}

/** The query that names a view; the overview is the bare address. */
export function viewQuery(view: CatalogView): Record<string, string> {
  if (view.kind === 'component') return { c: view.name }
  if (view.kind === 'search') return { q: view.query }
  if (view.kind === 'tokens') return { v: view.group ? `tokens.${view.group}` : 'tokens' }
  if (view.kind === 'kit') return { v: view.category ? `kit.${view.category}` : 'kit' }
  if (view.kind === 'parts') return { v: view.area ? `parts.${view.area}` : 'parts' }
  if (view.kind === 'all') return { v: 'all' }
  if (view.kind === 'gaps') return { v: 'gaps' }
  return {}
}

/** The sections of the Tokens part, in page order: the sidebar lists them and the part takes its titles from here. */
export const TOKEN_SECTIONS: { id: string, title: string }[] = [
  { id: 'roles', title: 'Semantic colour roles' },
  { id: 'palettes', title: 'Palettes' },
  { id: 'colors', title: 'Surfaces and colour tokens' },
  { id: 'typography', title: 'Typography' },
  { id: 'radius', title: 'Radii' },
  { id: 'shadows', title: 'Shadows' },
  { id: 'spacing', title: 'Spacing and sizes' },
  { id: 'zIndex', title: 'Z-index' },
  { id: 'motion', title: 'Motion' },
  { id: 'breakpoints', title: 'Breakpoints' },
  { id: 'iconSizes', title: 'Icon sizes' },
  { id: 'other', title: 'Other custom properties' },
  { id: 'components', title: 'Component defaults from app.config' },
]
export const tokenSectionTitle = (id: string) => TOKEN_SECTIONS.find(section => section.id === id)?.title ?? id

/** Display names of the feature areas (the folders under `components/`); every area of the manifest has one (catalogNav.test.ts), the folder name is only a fallback. */
export const AREA_TITLES: Record<string, string> = {
  app: 'App',
  board: 'Board',
  task: 'Task',
  topic: 'Topic',
  recap: 'New-day recap',
  statistics: 'Statistics',
  trash: 'Trash',
  settings: 'Settings',
  setup: 'Setup',
  notion: 'Notion',
  sync: 'Sync',
  nav: 'App bar',
  feedback: 'Feedback',
  updates: 'Updates',
  legal: 'Legal',
  overlay: 'Now window',
}
export const areaTitle = (area: string) => AREA_TITLES[area] ?? area


export interface CatalogGroup {
  /** `kit.<category>` or `parts.<area>`: also the `v` value that shows only this group. */
  id: string
  title: string
  rows: ManifestRow[]
}

/** The kit by category, in the order of `CATEGORY_TITLES`; library and app components together, A to Z (#1194). */
export function kitGroups(rows: ManifestRow[]): CatalogGroup[] {
  return (Object.keys(CATEGORY_TITLES) as CatalogCategory[])
    .map(category => ({
      id: `kit.${category}`,
      title: CATEGORY_TITLES[category],
      rows: rows.filter(row => row.tier === 'kit' && row.category === category).sort(byName),
    }))
    .filter(group => group.rows.length > 0)
}

/** The feature parts by area: the areas `AREA_TITLES` names first, in that order, then any other by name; each area A to Z (#1194). */
export function partGroups(rows: ManifestRow[]): CatalogGroup[] {
  const parts = rows.filter(row => row.tier === 'feature')
  const known = Object.keys(AREA_TITLES)
  const areas = [...new Set(parts.map(row => row.area))].sort((a, b) => {
    const [ia, ib] = [known.indexOf(a), known.indexOf(b)]
    return (ia < 0 ? known.length : ia) - (ib < 0 ? known.length : ib) || a.localeCompare(b)
  })
  return areas.map(area => ({ id: `parts.${area}`, title: areaTitle(area), rows: parts.filter(row => row.area === area).sort(byName) }))
}

/** Lowercased words of a search text; an empty list matches everything. */
export const searchWords = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean)

/** Every word must sit in the name, description, usage, category title or area of the row. */
export function matchesSearch(row: ManifestRow, words: string[]): boolean {
  if (words.length === 0) return true
  const haystack = [row.name, row.description, row.usage, row.kind, CATEGORY_TITLES[row.category], row.category, areaTitle(row.area)].join(' ').toLowerCase()
  return words.every(word => haystack.includes(word))
}

/** The groups with only the rows a search matches; groups left empty drop out. */
export function filterGroups(groups: CatalogGroup[], words: string[]): CatalogGroup[] {
  if (words.length === 0) return groups
  return groups.map(group => ({ ...group, rows: group.rows.filter(row => matchesSearch(row, words)) })).filter(group => group.rows.length > 0)
}

/** The groups with only the rows named (the rows without a live sample, #1172); groups left empty drop out. */
export function groupsOfRows(groups: CatalogGroup[], names: ReadonlySet<string>): CatalogGroup[] {
  return groups.map(group => ({ ...group, rows: group.rows.filter(row => names.has(row.name)) })).filter(group => group.rows.length > 0)
}

/** Where a component sits: the group its tile is in, for the breadcrumb and the sidebar highlight. */
export function groupOfRow(row: ManifestRow): { tier: 'kit' | 'parts', id: string, title: string } {
  return row.tier === 'kit'
    ? { tier: 'kit', id: `kit.${row.category}`, title: CATEGORY_TITLES[row.category] }
    : { tier: 'parts', id: `parts.${row.area}`, title: areaTitle(row.area) }
}

/** The components before and after one in its group, for stepping through a category without going back. */
export function neighbours(row: ManifestRow, rows: ManifestRow[]): { previous?: ManifestRow, next?: ManifestRow } {
  const group = [...kitGroups(rows), ...partGroups(rows)].find(candidate => candidate.id === groupOfRow(row).id)
  const index = group?.rows.findIndex(candidate => candidate.name === row.name) ?? -1
  if (!group || index < 0) return {}
  return { previous: group.rows[index - 1], next: group.rows[index + 1] }
}

/** A screen a component lives on: a route, linked when it is a static one. */
export interface Screen {
  label: string
  /** The route to open; absent for a dynamic route (`/tasks/[id]`) and for the app shell. */
  to?: string
}

/** The label of a component rendered by `app.vue` or a layout: it is on every screen. */
export const EVERY_SCREEN = 'Every screen (app shell)'

/** The route of a page file: `pages/settings/index.vue` → `/settings`, `pages/tasks/[id].vue` → `/tasks/[id]`. */
export function routeOfPage(file: string): string {
  const path = file.replace(/^pages\//, '').replace(/\.vue$/, '').replace(/(^|\/)index$/, '')
  return `/${path}`
}

/** Pages that are no screen of the app: the catalog itself. */
const NOT_A_SCREEN = new Set(['pages/ui.vue'])

/**
 * The screens a component lives on (#1194): its consumer files (`usedIn`) walked up through the components that render
 * them to the pages, nearest first (fewest steps, then A to Z); `app.vue` or a layout means every screen. Each component
 * is visited once, so a cycle ends. `[]` when no page renders it (a dev page only, or `<component :is>`).
 */
export function screensOf(row: ManifestRow, rows: ManifestRow[]): Screen[] {
  const byPath = new Map(rows.map(candidate => [candidate.path, candidate]))
  const seen = new Set([row.path])
  const found = new Map<string, Screen>()
  let level = [...row.usedIn]
  while (level.length) {
    const next: string[] = []
    const screens: Screen[] = []
    for (const file of level) {
      if (seen.has(file)) continue
      seen.add(file)
      if (file === 'app.vue' || file.startsWith('layouts/')) screens.push({ label: EVERY_SCREEN })
      else if (file.startsWith('pages/')) {
        if (NOT_A_SCREEN.has(file)) continue
        const route = routeOfPage(file)
        screens.push(route.includes('[') ? { label: route } : { label: route, to: route })
      } else next.push(...(byPath.get(file)?.usedIn ?? []))
    }
    for (const screen of screens.sort((a, b) => a.label.localeCompare(b.label))) if (!found.has(screen.label)) found.set(screen.label, screen)
    level = next
  }
  return [...found.values()]
}

export interface TilePreview {
  /** The example to render, or the default cell of a matrix. */
  example: CatalogExample
  /** `state` when the example is one of the entry's states: a focus sample is not focused on a tile. */
  group: 'matrix' | 'variant' | 'state' | 'content'
}

/**
 * The one sample that stands for a component on its tile: the default cell of a library matrix, else the first variant,
 * else the first state, else the first content case (an overlay entry's first example renders in its stage's tile form, #1154). `undefined` for an entry
 * without samples and a component without an entry.
 */
export function tilePreview(entry: CatalogEntry | undefined, axes: ThemeAxis[]): TilePreview | undefined {
  if (!entry || entry.sampleNote) return undefined
  if (entry.matrix) {
    const defaults = Object.fromEntries(axes.map(axis => [axis.axis, (axis.values.find(v => v.isDefault) ?? axis.values[0])?.value ?? '']))
    return { group: 'matrix', example: { id: 'default', props: { ...entry.matrix.props, ...defaults }, slot: entry.matrix.slot } }
  }
  const variant = entry.variants?.[0]
  if (variant) return { group: 'variant', example: variant }
  const state = entry.states[0]
  if (state) return { group: 'state', example: state }
  const content = entry.content?.[0]
  return content ? { group: 'content', example: content } : undefined
}

/** Where a catalog link points: always `/ui`, the view in the query (the page's guard adds `vp`, #1152). */
const to = (view: CatalogView) => ({ path: '/ui', query: viewQuery(view) })

/** The address of a component page, a group view or a search: what the sidebar marks as the current place. */
function placeOf(view: CatalogView, rows: ManifestRow[]): { group: string, component?: string, v: string } {
  if (view.kind === 'component') {
    const row = rows.find(candidate => candidate.name === view.name)
    return { group: row ? groupOfRow(row).id : '', component: view.name, v: '' }
  }
  const v = viewQuery(view).v ?? ''
  return { group: v, v }
}

/** The class of a group or tier that holds the current page: its title reads stronger, the page itself carries the fill. */
export const NAV_HOLDS_CURRENT = 'text-highlighted'

/** A tier or group row: a disclosure (a button with `aria-expanded`), its `to` only used by the rail's popover. */
const TRIGGER = { type: 'trigger' as const }

/**
 * The sidebar of `/ui` as one tree (#1150): Overview; Tokens ▸ all groups and the sections; Kit ▸ category ▸ components;
 * Feature parts ▸ area ▸ components; then "Everything on one page" in a second list. The branch of the current place is
 * open; the current page is `active` (the fill) with `aria-current="page"`. A tier or group row is a disclosure button,
 * not a link: the library draws a link with a folding chevron as a span with `aria-expanded` inside the link, which axe
 * refuses (`aria-allowed-attr`); a button cannot carry `aria-current`, so the row that holds the page is marked by
 * `NAV_HOLDS_CURRENT` (and a screen-reader note, CatalogNav.vue). Group views stay one step away: the breadcrumb, the
 * overview's group headings and, in the icon rail, the popover links (`to`). The full search results (`?q=`) add a
 * "Results: …" place on top, and it is the only current one (#1153); the gaps view (#1172) does the same with "Without a live sample". A component row in `noSample` (no live sample, #1155) carries `noSample: true`.
 */
export function navTree(rows: ManifestRow[], view: CatalogView, noSample: ReadonlySet<string> = new Set()): NavigationMenuItem[][] {
  const searching = view.kind === 'search'
  const place: { group: string, component?: string, v: string } = searching ? { group: '', v: '' } : placeOf(view, rows)
  const page = (on: boolean) => (on ? { 'active': true, 'aria-current': 'page' as const } : { active: false })
  /** A tier or group row that holds the current page (or, for a group view, is it). */
  const branch = (holds: boolean) => (holds ? { active: false, class: NAV_HOLDS_CURRENT } : { active: false })
  const inTier = (id: 'tokens' | 'kit' | 'parts') => place.group === id || place.group.startsWith(`${id}.`)

  const component = (row: ManifestRow): NavigationMenuItem => ({
    label: row.name,
    to: to({ kind: 'component', name: row.name }),
    ...page(place.component === row.name),
    // a row without a live sample (#1155): CatalogNav draws the marker and its accessible name
    ...(noSample.has(row.name) ? { noSample: true } : {}),
  })
  const group = (item: CatalogGroup): NavigationMenuItem => ({
    label: item.title,
    badge: item.rows.length,
    to: { path: '/ui', query: { v: item.id } },
    ...TRIGGER,
    defaultOpen: place.group === item.id,
    ...branch(place.group === item.id),
    children: item.rows.map(component),
  })
  const overview = view.kind === 'overview'
  return [[
    ...(view.kind === 'search' ? [{ label: `Results: ${view.query}`, icon: 'i-ph-magnifying-glass', to: to(view), ...page(true) }] : []),
    ...(view.kind === 'gaps' ? [{ label: 'Without a live sample', icon: 'i-ph-circle-dashed', to: to(view), ...page(true) }] : []),
    { label: 'Overview', icon: 'i-ph-squares-four', to: to({ kind: 'overview' }), ...page(overview) },
    {
      label: 'Tokens',
      icon: 'i-ph-palette',
      to: to({ kind: 'tokens' }),
      ...TRIGGER,
      defaultOpen: inTier('tokens'),
      ...branch(inTier('tokens')),
      children: [
        { label: 'All token groups', to: to({ kind: 'tokens' }), ...page(place.v === 'tokens') },
        ...TOKEN_SECTIONS.map(section => ({ label: section.title, to: to({ kind: 'tokens', group: section.id }), ...page(place.v === `tokens.${section.id}`) })),
      ],
    },
    {
      label: 'Kit',
      icon: 'i-ph-cube',
      to: to({ kind: 'kit' }),
      ...TRIGGER,
      // the overview opens the kit: the first thing to look at
      defaultOpen: inTier('kit') || overview,
      ...branch(inTier('kit')),
      children: kitGroups(rows).map(group),
    },
    {
      label: 'Feature parts',
      icon: 'i-ph-puzzle-piece',
      to: to({ kind: 'parts' }),
      ...TRIGGER,
      defaultOpen: inTier('parts'),
      ...branch(inTier('parts')),
      children: partGroups(rows).map(group),
    },
  ], [
    { label: 'Everything on one page', icon: 'i-ph-rows', to: to({ kind: 'all' }), ...page(place.v === 'all') },
  ]]
}
