<!--
@page UiCatalog
@description Dev-only catalog of the UI kit: the kit and the feature parts as live tiles, one page per component, and the tokens by group, generated from the doc blocks, `catalog/` and the real stylesheets.
@usage
- `/ui` in `npm run dev` and in the E2E build
- Every other build removes the route (`pages:extend`, `lib/devPages.ts`), so nothing of this page ships
@responsibility
- One route, the view in the address (`?v=tokens.colors`, `?v=kit.action`, `?v=parts.board`, `?c=UButton`, `?v=all`, `?v=gaps`; dev-tools/ui-catalog/catalogNav.ts), so every view can be linked and the back button works
- The overview says "N of M with a live sample" (every manifest row counts, #1155 D3) and the nav and tiles mark the rows without one; a link under the line opens `?v=gaps`, the tiles of only those rows (#1172)
- Sidebar navigation from 1024 px: the whole catalog as one tree (#1150) on a panel one step darker than the page (`--fill-on-canvas`, #1187), folding to an icon rail that stays folded on every catalog page; the fold control is the sidebar icon at the left end of the top bar, where the phone's menu button sits (one place for the navigation control at every width, as in the Nuxt UI dashboard template); below 1024 px the same tree in a left drawer from the menu button, closed by a navigation
- A search field with quick results under it (#1153); typing never changes the page, "Show all" opens the results page `?q=`, which has the quick panel's groups (Kit, Feature parts, Tokens) with the best match first, ranked like `npm run ui:find` (#1192)
- The viewport and sample-language switches are the kit `SegmentedChoice` at the right end of the top bar and apply to every sample (#1152); the viewport is in the address (`vp=mobile`) and every catalog link keeps it
- The top bar is white with a hairline under it (#1187, user 2026-12-11; replaces the darker bar of #1184): it sets the chrome apart from the paper below, and the `SegmentedChoice` track (`--ui-bg-muted`) and its picked chip read on it as on any white sheet
- Replaces the hand-written `/styleguide`; chrome is English (epic decision D2), light only
- Mounts the parts from `dev-tools/ui-catalog/`: nothing of the catalog sits in a folder shipped code imports from
- `data-kd-ui-catalog` marks the page; the build-output test (tests/config/ui-catalog-build-output.test.ts) searches a production build for it
- `data-kd-catalog-ready` is set once every entry has loaded; the specs wait for it
- Every link of the chrome is at least 24 px high (WCAG 2.2 target size), so the rule holds whatever sits next to it; `ui-shell.spec.ts` measures it
- A sample or tile preview never scrolls the page (`sampleScrollGuard`, kd#152): the page stays where it was loaded, so the sticky header covers no link by accident; `ui-shell.spec.ts` checks both
- Hides the app bar (`appNav: false`): a tool page, not a destination of the app
-->
<template>
  <div data-kd-ui-catalog class="px-safe min-h-dvh bg-page" :data-kd-catalog-ready="ready || undefined">
    <!-- white over the paper (#1187): one clean bar over the content; the SegmentedChoice track (`--ui-bg-muted`) reads on it as on any sheet -->
    <header class="pt-safe sticky top-0 z-20 border-b border-default bg-default">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 lg:h-14 lg:flex-nowrap lg:px-6">
        <!-- the sidebar toggle sits where the phone's menu button sits: one place for the navigation control at every width (#1187) -->
        <UButton
          class="max-lg:hidden"
          color="neutral"
          variant="ghost"
          icon="i-lucide-panel-left"
          square
          :aria-label="collapsed ? 'Expand sidebar' : 'Collapse sidebar'"
          :aria-expanded="!collapsed"
          aria-controls="ui-catalog-sidebar"
          data-kd-sidebar-toggle
          @click="collapsed = !collapsed"
        />
        <UButton
          ref="menuButton"
          class="lg:hidden"
          color="neutral"
          variant="ghost"
          icon="i-lucide-list"
          square
          aria-label="Open navigation"
          aria-haspopup="dialog"
          :aria-expanded="drawer"
          @click="drawer = true"
        />
        <!-- opened from the button above, not a trigger slot: the slot would take `class`, the sheet's width belongs on the content -->
        <USlideover v-model:open="drawer" side="left" title="UI catalog" class="max-w-80" @after:leave="returnFocus">
          <template #body>
            <UiCatalogNav :manifest="manifest" :view="view" :missing="coverage.missing" />
          </template>
        </USlideover>
        <NuxtLink :to="{ path: '/ui' }" class="font-display inline-flex min-h-6 shrink-0 items-center text-lg text-highlighted">UI catalog</NuxtLink>
        <div class="order-last w-full lg:order-0 lg:w-auto lg:max-w-md lg:flex-1">
          <UiCatalogSearch :manifest="manifest" />
        </div>
        <div class="ml-auto flex items-center gap-x-5" role="group" aria-label="Sample settings">
          <span class="flex items-center gap-2 max-sm:hidden">
            <span class="text-xs text-muted" aria-hidden="true">Viewport</span>
            <SegmentedChoice v-model="viewport" label="Viewport" :options="VIEWPORTS" />
          </span>
          <span class="flex items-center gap-2">
            <span class="text-xs text-muted" aria-hidden="true">Language</span>
            <!-- a phone stretches the kit track over its row: the catalog keeps the pair compact without touching the kit -->
            <span class="inline-flex">
              <SegmentedChoice :model-value="sampleLocale" label="Sample language" :options="LOCALES" @update:model-value="chooseLocale" />
            </span>
          </span>
        </div>
      </div>
    </header>

    <div class="flex items-start">
      <!-- a panel one step darker than the page (the canvas fill), flush to the edge from under the bar to the bottom of the window (#1187) -->
      <aside
        id="ui-catalog-sidebar"
        class="sticky top-14 hidden h-[calc(100dvh-3.5rem)] shrink-0 flex-col border-r border-default bg-(--fill-on-canvas) py-4 lg:flex"
        :class="collapsed ? 'w-16 px-2' : 'w-72 px-4'"
        aria-label="Catalog sidebar"
      >
        <UiCatalogNav class="min-h-0 flex-1 overflow-y-auto" :manifest="manifest" :view="view" :collapsed="collapsed" :missing="coverage.missing" />
      </aside>
      <main class="min-w-0 flex-1 px-4 py-6 pb-24 lg:px-8">
        <h1 class="sr-only">UI catalog</h1>
        <p v-if="!ready" class="text-sm text-muted" role="status">Loading entries…</p>
        <UiCatalogComponentGroups
          v-else-if="view.kind === 'search'"
          :title="`Results: ${view.query}`"
          :intro="foundIntro"
          :groups="foundGroups"
          :link-groups="false"
          :resolved="resolved"
          :empty-text="found.total ? '' : `Nothing matches “${view.query}”.`"
        >
          <section v-if="found.sections.length" aria-labelledby="results-tokens" class="space-y-3">
            <h3 id="results-tokens" class="font-display flex items-baseline gap-2 text-lg text-highlighted">
              Tokens <span class="font-sans text-xs text-muted">{{ found.sections.length }}</span>
            </h3>
            <ul class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <li v-for="section in found.sections" :key="section.id" class="relative rounded-lg bg-default p-4 shadow-(--shadow-task)">
                <NuxtLink :to="{ path: '/ui', query: { v: `tokens.${section.id}` } }" class="font-display inline-flex min-h-6 items-center text-lg text-highlighted after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:outline-2 focus-visible:after:outline-primary">
                  {{ section.title }}
                </NuxtLink>
              </li>
            </ul>
          </section>
        </UiCatalogComponentGroups>
        <template v-else-if="view.kind === 'component' && currentRow">
          <nav aria-label="Breadcrumb" class="mb-4 flex flex-wrap items-center gap-x-2 text-sm text-muted">
            <NuxtLink :to="{ path: '/ui', query: { v: crumb.tier } }" class="inline-flex min-h-6 min-w-6 items-center justify-center hover:underline hover:underline-offset-2">{{ crumb.tier === 'kit' ? 'Kit' : 'Feature parts' }}</NuxtLink>
            <span aria-hidden="true">/</span>
            <NuxtLink :to="{ path: '/ui', query: { v: crumb.id } }" class="inline-flex min-h-6 min-w-6 items-center justify-center hover:underline hover:underline-offset-2">{{ crumb.title }}</NuxtLink>
          </nav>
          <UiCatalogComponentCard :key="currentRow.name" :row="currentRow" :resolved="resolved[currentRow.name]" :viewport="viewport" />
          <nav aria-label="Neighbours" class="mt-12 flex justify-between gap-4 border-t border-default pt-4 text-sm">
            <NuxtLink v-if="around.previous" :to="{ path: '/ui', query: { c: around.previous.name } }" class="inline-flex min-h-6 items-center text-default hover:underline hover:underline-offset-2">← {{ around.previous.name }}</NuxtLink>
            <span v-else />
            <NuxtLink v-if="around.next" :to="{ path: '/ui', query: { c: around.next.name } }" class="inline-flex min-h-6 items-center text-default hover:underline hover:underline-offset-2">{{ around.next.name }} →</NuxtLink>
          </nav>
        </template>
        <template v-else-if="view.kind === 'gaps'">
          <nav aria-label="Breadcrumb" class="mb-4 flex flex-wrap items-center gap-x-2 text-sm text-muted">
            <NuxtLink :to="{ path: '/ui' }" class="inline-flex min-h-6 min-w-6 items-center justify-center hover:underline hover:underline-offset-2">Overview</NuxtLink>
            <span aria-hidden="true">/</span>
            <span aria-current="page">Without a live sample</span>
          </nav>
          <UiCatalogComponentGroups
            title="Without a live sample"
            :intro="gapsIntro"
            :groups="gapGroups"
            :resolved="resolved"
            :link-groups="false"
            empty-text="Every row has a live sample."
          />
        </template>
        <UiCatalogTokensPart v-else-if="view.kind === 'tokens'" :group="view.group" />
        <UiCatalogComponentGroups
          v-else-if="view.kind === 'kit'"
          :title="view.category ? `Kit: ${kit[0]?.title ?? ''}` : 'Kit'"
          :intro="view.category ? undefined : KIT_INTRO"
          :groups="kit"
          :resolved="resolved"
          :link-groups="!view.category"
        />
        <UiCatalogComponentGroups
          v-else-if="view.kind === 'parts'"
          :title="view.area ? `Feature parts: ${parts[0]?.title ?? ''}` : 'Feature parts'"
          :intro="view.area ? undefined : PARTS_INTRO"
          :groups="parts"
          :resolved="resolved"
          :link-groups="!view.area"
        />
        <div v-else-if="view.kind === 'all'" class="space-y-16">
          <UiCatalogTokensPart group="*" />
          <UiCatalogComponentsPart :manifest="manifest" :resolved="resolved" :viewport="viewport" />
        </div>
        <div v-else class="space-y-10">
          <div>
            <h2 tabindex="-1" class="font-display text-2xl text-highlighted outline-none" data-kd-view-title>Overview</h2>
            <p class="mt-1 max-w-3xl text-sm text-muted">
              {{ kitCount }} kit components build every screen; {{ manifest.length - kitCount }} feature parts each serve one. Pick a tile for variants, states and when to use it.
            </p>
            <!-- every manifest row counts (#1155 D3): a feature part without an entry is a gap too; the number moves when an entry gains a sample -->
            <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <p class="flex items-center gap-2 text-default" data-kd-coverage>
                <UIcon name="i-lucide-circle-dashed" class="size-4 shrink-0 text-muted" aria-hidden="true" />
                <span>{{ coverage.covered }} of {{ coverage.total }} with a live sample</span>
              </p>
              <!-- the gap list (#1172): a view of its own, so it can be linked and the back button works -->
              <NuxtLink v-if="coverage.missing.length" :to="{ path: '/ui', query: viewQuery({ kind: 'gaps' }) }" class="inline-flex min-h-6 items-center text-default underline underline-offset-2 hover:text-highlighted" data-kd-gaps-link>
                Show the {{ coverage.missing.length }} without a live sample
              </NuxtLink>
              <span v-else class="text-muted">Every row has a live sample</span>
            </div>
          </div>
          <UiCatalogComponentGroups title="Kit" :intro="KIT_INTRO" :groups="kit" :resolved="resolved" :heading-level="3" />
          <UiCatalogComponentGroups title="Feature parts" :intro="PARTS_INTRO" :groups="parts" :resolved="resolved" :heading-level="3" />
        </div>
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from '#imports'
import { LOCALE_STORAGE_KEY } from '~/utils/localeResolution'
import SegmentedChoice from '~/components/ui/SegmentedChoice.vue'
import UiCatalogNav from '~/dev-tools/ui-catalog/CatalogNav.vue'
import UiCatalogSearch from '~/dev-tools/ui-catalog/CatalogSearch.vue'
import UiCatalogComponentCard from '~/dev-tools/ui-catalog/ComponentCard.vue'
import UiCatalogComponentGroups from '~/dev-tools/ui-catalog/ComponentGroups.vue'
import UiCatalogComponentsPart from '~/dev-tools/ui-catalog/ComponentsPart.vue'
import UiCatalogTokensPart from '~/dev-tools/ui-catalog/TokensPart.vue'
import { coverage as coverageOf } from '~/dev-tools/ui-catalog/catalogModel'
import { type CatalogGroup, groupOfRow, groupsOfRows, kitGroups, neighbours, parseView, partGroups, viewQuery } from '~/dev-tools/ui-catalog/catalogNav'
import { installSampleScrollGuard } from '~/dev-tools/ui-catalog/sampleScrollGuard'
import { searchCatalog } from '~/dev-tools/ui-catalog/searchModel'
import { tokenRefs } from '~/dev-tools/ui-catalog/tokenCatalog'
import { useCatalog } from '~/dev-tools/ui-catalog/useCatalog'

definePageMeta({ appNav: false, layout: false })

const KIT_INTRO = 'What a screen is built from: the Nuxt UI components in use, the shared primitives under components/ui and every app component with three or more consumers. Look here first.'
const PARTS_INTRO = 'Compositions that serve one screen or flow, by area. Reuse one only inside its own feature.'
const VIEWPORTS = [{ value: 'desktop', label: 'Desktop' }, { value: 'mobile', label: '390 px' }] as const
const LOCALES = [{ value: 'de', label: 'de' }, { value: 'en', label: 'en' }] as const

const route = useRoute()
const router = useRouter()
const { manifest, resolved, ready, load } = useCatalog()
const { locale, setLocale } = useI18n()

/** The phone drawer and the sidebar's icon rail; one route, so the rail stays as it is on every catalog page. */
const drawer = ref(false)
const collapsed = ref(false)
const menuButton = ref<{ $el: HTMLElement } | null>(null)

/** The drawer hands the focus back to the button that opened it, also when a navigation closed it. */
function returnFocus() {
  menuButton.value?.$el.focus()
}

const view = computed(() => parseView(route.query, manifest))
/** How many manifest rows show a live sample (#1155): shown on the overview, drawn as a marker on the tiles and nav rows without one. */
const coverage = computed(() => coverageOf(manifest, Object.values(resolved).filter(result => !result.error).map(result => result.entry)))
const allKit = computed(() => kitGroups(manifest))
const allParts = computed(() => partGroups(manifest))
/** The gaps view (#1172): the overview's groups with only the rows that have no live sample, in the overview's order. */
const gapGroups = computed(() => groupsOfRows([...allKit.value, ...allParts.value], new Set(coverage.value.missing)))
const gapsIntro = computed(() => (coverage.value.missing.length ? `${coverage.value.missing.length} of ${coverage.value.total} rows have no live sample yet. Each tile shows a skeleton and a dashed-circle marker.` : undefined))
const kitCount = computed(() => manifest.filter(row => row.tier === 'kit').length)

const kit = computed(() => {
  const current = view.value
  return current.kind === 'kit' && current.category ? allKit.value.filter(group => group.id === `kit.${current.category}`) : allKit.value
})
const parts = computed(() => {
  const current = view.value
  return current.kind === 'parts' && current.area ? allParts.value.filter(group => group.id === `parts.${current.area}`) : allParts.value
})

/** The full results page (`?q=`, #1153): every match, in the quick panel's groups (Kit, Feature parts, Tokens), best first (#1192). */
const found = computed(() => searchCatalog(view.value.kind === 'search' ? view.value.query : '', manifest, tokenRefs))
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const foundIntro = computed(() => {
  const { rows, sections } = found.value
  const parts = [rows.length ? plural(rows.length, 'component', 'components') : '', sections.length ? plural(sections.length, 'token group', 'token groups') : ''].filter(Boolean)
  return parts.length ? `${parts.join(' and ')} match, best first. Refine the search in the field above.` : undefined
})
const foundGroups = computed<CatalogGroup[]>(() => [
  { id: 'kit', title: 'Kit', rows: found.value.tiers.kit },
  { id: 'parts', title: 'Feature parts', rows: found.value.tiers.parts },
].filter(group => group.rows.length > 0))

const currentRow = computed(() => {
  const current = view.value
  return current.kind === 'component' ? manifest.find(row => row.name === current.name) : undefined
})
const crumb = computed(() => (currentRow.value ? groupOfRow(currentRow.value) : { tier: 'kit' as const, id: 'kit', title: '' }))
const around = computed(() => (currentRow.value ? neighbours(currentRow.value, manifest) : {}))

/**
 * The sample viewport lives in the address (`vp=mobile`, #1152), so a reload or a shared link shows the same; desktop
 * is the bare address. A pick replaces the entry: the back button steps through places, not through toggles.
 */
const viewport = computed<'desktop' | 'mobile'>({
  get: () => (route.query.vp === 'mobile' ? 'mobile' : 'desktop'),
  set: (next) => {
    const { vp: _drop, ...rest } = route.query
    router.replace({ query: next === 'mobile' ? { ...rest, vp: 'mobile' } : rest })
  },
})

/**
 * Every catalog link carries the viewport on: one guard instead of `vp` in the nav, tiles, breadcrumb, alternatives,
 * neighbours, token cards and search. A navigation that changes nothing but `vp` (the switch itself) passes untouched.
 */
const removeViewportGuard = router.beforeEach((to, from) => {
  const vp = from.query.vp
  if (to.path !== '/ui' || from.path !== '/ui' || typeof vp !== 'string' || to.query.vp !== undefined) return
  const { vp: _vp, ...fromRest } = from.query
  if (JSON.stringify(fromRest) === JSON.stringify(to.query)) return
  return { ...to, query: { ...to.query, vp } }
})
onBeforeUnmount(() => removeViewportGuard())

const sampleLocale = computed(() => (locale.value === 'en' ? 'en' : 'de'))

/** The language toggle is the app locale: set it and remember it the way `?lang=` does (`kando-locale`). */
async function chooseLocale(next: string) {
  if (next !== 'de' && next !== 'en') return
  await setLocale(next)
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, next)
  } catch {
    // Storage blocked: the locale still applies for this session.
  }
}

// A new view starts at its top with the focus on its title, like a page change; the phone drawer closes (and hands the focus back to its button).
// Keyed on the view alone (a string, not a fresh array): picking a viewport changes only `vp` and keeps the focus on the switch.
watch(() => JSON.stringify(viewQuery(view.value)), async () => {
  const fromDrawer = drawer.value
  drawer.value = false
  await nextTick()
  window.scrollTo({ top: 0 })
  if (!fromDrawer) document.querySelector<HTMLElement>('[data-kd-view-title]')?.focus({ preventScroll: true })
})

// Before any sample mounts: a sample never scrolls the page (kd#152)
const removeScrollGuard = import.meta.client ? installSampleScrollGuard() : undefined
onBeforeUnmount(() => removeScrollGuard?.())

onMounted(load)
</script>
