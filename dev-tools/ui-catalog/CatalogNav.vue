<!--
@component UiCatalogNav
@description The navigation of `/ui`: the whole catalog as one tree (Overview, Tokens by section, Kit by category, Feature parts by area), then "Everything on one page".
@usage
- `<UiCatalogNav :manifest="manifest" :view="view" :collapsed="collapsed" />` in the sidebar of `pages/ui.vue` and in its phone drawer
@responsibility
- List what the page holds from the manifest and the token sections (`navTree` in catalogNav.ts), never a typed list of components
- The branch of the current page is open on load and its row is scrolled into view inside the tree's own box (on load, when the drawer opens, after every view change; a row in view stays put, one out of view comes in to the nearest edge plus one row; the window never moves, #1194); the current page carries the fill and `aria-current="page"`, the group and tier that hold it a stronger title and a screen-reader note (a disclosure button cannot carry `aria-current`); in the icon rail the tier that holds it carries the fill; a "Results: …" place on top while the full search results show (#1153), then the only current one
- The current page's fill is the solid neutral marker (`bg-inverted`), never green (The One Lamp Rule) and never the faint light fill of the library, which reads as nothing on the paper (#1150)
- A tier or group row is a disclosure button (a link with a folding chevron inside fails axe `aria-allowed-attr`); its view is one step away (breadcrumb, overview headings, "All token groups"); collapsed to an icon rail, a tier opens its groups as a popover of links, a link shows its name as a tooltip and carries it as its `aria-label` (an icon alone has no name, #1187)
- Icons are in the label's ink (`text-muted`), never Nuxt UI's dimmed tone: folded to the rail they are all that names a place, and the dimmed grey read as nothing on the sidebar's ground (#1187); component rows are names in sans, not code (#1188)
- Rows are 32 px on a desktop and 44 px below 1024 px, where the tree is the phone drawer (DESIGN.md touch floor)
- A component without a live sample (`missing`, from the coverage of the overview, #1155) carries a dashed circle after its name and ", no live sample" for a screen reader, so the gap is not colour alone
- Links are plain router links to `/ui?…`, so every view has an address and the back button works; each is at least 24 px high
- Pattern: navigate between the catalog's places, aligned with the Nuxt UI dashboard template (vertical UNavigationMenu, nested children, tooltip and popover when collapsed)
- Chrome of the dev tool: English, light only
-->
<template>
  <nav ref="root" aria-label="Catalog">
    <UNavigationMenu
      :key="openKey"
      orientation="vertical"
      color="neutral"
      variant="pill"
      :collapsed="collapsed"
      :items="items"
      tooltip
      popover
      :ui="{ link: 'min-h-8 max-lg:min-h-11', childLink: 'min-h-8 max-lg:min-h-11', linkLeadingIcon: 'text-muted', separator: 'my-2' }"
    >
      <template #item-label="{ item }">
        <!-- the name truncates, the marker stays: a long name must not push it out of the row, and the markers line up in one column -->
        <span v-if="item.noSample" class="flex w-full min-w-0 items-center gap-2">
          <span class="truncate">{{ item.label }}</span>
          <UIcon name="i-lucide-circle-dashed" class="ml-auto size-4 shrink-0 opacity-70" aria-hidden="true" data-kd-no-sample-marker />
          <span class="sr-only">, no live sample</span>
        </span>
        <template v-else>{{ item.label }}</template><span v-if="holds(item)" class="sr-only">, holds the current page</span>
      </template>
    </UNavigationMenu>
  </nav>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { NavigationMenuItem } from '@nuxt/ui'
import { NAV_HOLDS_CURRENT, groupOfRow, navTree, type CatalogView } from './catalogNav'
import type { ManifestRow } from './catalogModel'

defineOptions({ name: 'UiCatalogNav' })

const props = withDefaults(defineProps<{
  manifest: ManifestRow[]
  view: CatalogView
  /** The icon rail of the sidebar. */
  collapsed?: boolean
  /** Names of the components without a live sample (`coverage().missing`). */
  missing?: string[]
}>(), { collapsed: false, missing: () => [] })

/** The current page: a solid neutral fill, its icon and chevron in the same inverted text. */
const PAGE_UI = { linkLeadingIcon: 'text-inverted', linkTrailingIcon: 'text-inverted' }
const PAGE_CLASS = 'text-inverted before:bg-inverted hover:before:bg-inverted'

const holds = (item: NavigationMenuItem) => typeof item.class === 'string' && item.class.split(' ').includes(NAV_HOLDS_CURRENT)

function dress(item: NavigationMenuItem, top = false): NavigationMenuItem {
  const children = item.children?.map(child => dress(child))
  // the icon rail shows only the four tiers: the one that holds the page carries the fill there, or the rail says nowhere where one is
  const page = item['aria-current'] === 'page' || (props.collapsed && top && holds(item))
  return {
    ...item,
    class: [item.class, page ? PAGE_CLASS : ''].filter(Boolean).join(' ') || undefined,
    ...(page ? { ui: PAGE_UI } : {}),
    // folded, a place is an icon alone: its name (and where the page is) goes on the link itself, the tooltip only shows it on hover (#1187)
    ...(props.collapsed && top ? { 'aria-label': `${item.label}${holds(item) ? ', holds the current page' : ''}` } : {}),
    ...(item.badge !== undefined ? { badge: { label: String(item.badge), color: 'neutral' as const, variant: page ? 'solid' as const : 'soft' as const } } : {}),
    ...(children ? { children } : {}),
  }
}

const items = computed(() => navTree(props.manifest, props.view, new Set(props.missing)).map(list => list.map(item => dress(item, true))))

const root = ref<HTMLElement | null>(null)

/** The nearest ancestor that scrolls (the sidebar's own box, the drawer's body), never the window. */
function scrollBox(element: HTMLElement): HTMLElement | null {
  for (let box = element.parentElement; box && box !== document.body; box = box.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight) return box
  }
  return null
}

/**
 * Keeps the current page's row in view (#1194): on load, in the drawer when it opens, and after every view change, the
 * box the tree scrolls in moves just enough to show the row (nearest edge); a row already in view moves nothing. Only that
 * box scrolls: the window stays where the page put it (`pages/ui.vue` sends a new view to its top).
 */
async function revealCurrent() {
  if (!import.meta.client) return
  await nextTick()
  const row = root.value?.querySelector<HTMLElement>('[aria-current="page"]')
  const box = row && scrollBox(row)
  if (!row || !box) return
  const [rowRect, boxRect] = [row.getBoundingClientRect(), box.getBoundingClientRect()]
  // a row in view stays put (a click on a row never moves the tree under the pointer)
  if (rowRect.top >= boxRect.top && rowRect.bottom <= boxRect.bottom) return
  // one row of room past the edge, so the row never sits flush against it and its neighbour shows which way the list goes
  const margin = row.offsetHeight
  if (rowRect.top < boxRect.top + margin) box.scrollTop -= boxRect.top + margin - rowRect.top
  else if (rowRect.bottom > boxRect.bottom - margin) box.scrollTop += rowRect.bottom - (boxRect.bottom - margin)
}
onMounted(revealCurrent)
watch(() => JSON.stringify(props.view), revealCurrent, { flush: 'post' })

/** Re-mount when the page moves to another group or tier, so the branch of the new page opens by itself; inside one group the folds stay as the user left them. */
const openKey = computed(() => {
  const view = props.view
  if (view.kind === 'component') {
    const row = props.manifest.find(candidate => candidate.name === view.name)
    return row ? groupOfRow(row).id : view.kind
  }
  if (view.kind === 'tokens') return 'tokens'
  if (view.kind === 'kit') return view.category ? `kit.${view.category}` : 'kit'
  if (view.kind === 'parts') return view.area ? `parts.${view.area}` : 'parts'
  return view.kind
})
</script>
