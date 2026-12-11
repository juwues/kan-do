<!--
@component UiCatalogComponentCard
@description One component on `/ui`: its identity (name, description, labelled details), its live samples on one white sheet, then a Usage section for developers with Avoid and the alternatives. The page of a component, and one block of the one-page view.
@usage
- `<UiCatalogComponentCard :row="row" :resolved="resolved[row.name]" :viewport="viewport" :heading-level="2" />`
@responsibility
- Print the texts of the manifest row (doc block, or the entry of a Nuxt UI component) and never type one of them again, flat on the paper
- Three parts in reading order (#1188): identity (the name as a sans heading, never monospace; the description right under it; a `dl` of Kind, Used in, Lives on and File or Library (the long path last, so a phone wraps only it), no middle-dot line; the tier is left out, the breadcrumb and group headings say it), the sheet, then Usage with Avoid and Alternatives as its sub-headings; `@usage`/`@avoid` render through `UiCatalogDocText` (`- ` bullets, backtick code)
- States show how the component reacts (disabled, loading, error, focus, selected, open), Content what goes into it (long German copy, an icon alone, no content, #1197), so a look check finds every focus ring in one part and the stress cases in another
- Every view of the component sits on one `PageSheet` (`data-kd-component-sheet`): Values, Theme matrix, Variants, States, Content, each a part under its own heading, split by a hairline (DESIGN.md "Sheets on a desk": one concern is one sheet); a part with nothing to show is left out; a render error shows inside the sheet, an entry without samples shows its note flat and no sheet
- An overlay entry (`stage`, #1154) shows each example open on its own stage (UiCatalogOverlayStage) inside its Variants, States or Content part, never a part of its own: menu stages side by side, window stages one under the other
- Accepted exception (#1151, user 2026-12-10): card-shaped samples (TaskCard, the dialogs and menus of the overlay stages, the `PageSheet` sections of /settings/data, #1162, the `GithubTokenRow` sheet and the Notion setup flow's shell, #1163; the stand-in board and footer frame of #1164) sit on this sheet, against "never a sheet on a sheet": the sheet is a catalog stage, not app UI, so a sample is judged on white, where most kit components live. Not a DESIGN.md rule; it holds for `/ui` alone
- A library matrix shows the values the app uses first (`usedValues` of the manifest plus the theme default, compact: one grid and a strip per further axis); "Whole theme" shows every combination. `full` (the one-page view, which the fingerprint spec reads) starts on the whole theme
- A component without samples says why (`sampleNote`) or that it has no entry, and links the screen it lives on when the entry names one
- The viewport switch narrows each part's sample frame (`data-kd-sample-frame`) inside the sheet to 390 px, never the sheet, its parts or their hairlines; media queries still follow the window, so the real 390 px check stays the E2E viewport
- Chrome is English, light only; each matrix scrolls inside its own focusable region, so the page never scrolls sideways
-->
<template>
  <article :id="`component-${row.name}`" class="space-y-6" :aria-labelledby="`component-${row.name}-title`">
    <!-- identity (#1188): what it is, before how it looks and how to use it -->
    <header class="space-y-3">
      <!-- a name, not code: sans like the rest of the page; monospace is left for code (#1188) -->
      <component :is="`h${headingLevel}`" :id="`component-${row.name}-title`" tabindex="-1" class="text-2xl font-semibold break-all text-highlighted outline-none" :data-kd-view-title="headingLevel === 2 ? '' : undefined">
        {{ row.name }}
      </component>
      <p class="max-w-3xl text-body wrap-break-word text-default" data-kd-component-description>{{ row.description }}</p>
      <!-- labelled facts, no middle-dot line; the tier is left out: the breadcrumb and the group headings say it (#1188 D1) -->
      <dl class="flex flex-wrap gap-x-10 gap-y-3 pt-1 text-sm" :aria-label="`${row.name} details`" data-kd-component-details>
        <div>
          <dt class="text-xs text-muted">Kind</dt>
          <dd class="text-default">{{ row.kind }}</dd>
        </div>
        <div>
          <dt class="text-xs text-muted">Used in</dt>
          <dd class="text-default">{{ consumers }}</dd>
        </div>
        <div v-if="entry?.screen">
          <dt class="text-xs text-muted">Lives on</dt>
          <dd><NuxtLink :to="entry.screen" class="inline-flex min-h-6 items-center font-mono text-xs text-default underline underline-offset-2">{{ entry.screen }}</NuxtLink></dd>
        </div>
        <div class="min-w-0">
          <dt class="text-xs text-muted">{{ row.source === 'nuxt-ui' ? 'Library' : 'File' }}</dt>
          <dd v-if="row.source === 'nuxt-ui'" class="text-default">Nuxt UI</dd>
          <dd v-else class="font-mono text-xs break-all text-default">{{ row.path }}</dd>
        </div>
      </dl>
    </header>

    <p v-if="!entry" class="max-w-2xl text-sm text-muted" data-testid="catalog-no-entry">No isolated preview: a feature part is reviewed on the screen it serves.</p>
    <p v-else-if="entry.sampleNote" class="max-w-2xl text-sm text-muted" data-testid="catalog-sample-note">No live sample: {{ entry.sampleNote }}</p>
    <PageSheet v-else-if="resolved?.error || component" data-kd-component-sheet>
      <p v-if="resolved?.error" role="alert" class="text-sm text-error">Could not render the samples: {{ resolved.error }}</p>
      <div v-else-if="component" class="divide-y divide-default">
        <!-- the switch names itself (its legend): a heading above it would say "Values" twice -->
        <div v-if="hasThemeChoice" class="pb-6">
          <UiCatalogSegmentedChoice
            v-model="values"
            label="Values"
            :options="[{ value: 'used', label: 'In use' }, { value: 'theme', label: 'Whole theme' }]"
          />
        </div>

        <section v-if="matrix.length" :aria-labelledby="`component-${row.name}-matrix`" class="space-y-4 py-6 first:pt-0 last:pb-0">
          <component :is="`h${headingLevel + 1}`" :id="`component-${row.name}-matrix`" class="font-display text-lg text-highlighted">Theme matrix</component>
          <section
            v-for="section in matrix"
            :key="section.title"
            :aria-label="`${row.name} ${section.title || 'matrix'}`"
            :style="frameStyle"
            class="space-y-1"
            data-kd-sample-frame
          >
            <component :is="`h${headingLevel + 2}`" v-if="section.title" class="text-xs text-muted">{{ section.title }}</component>
            <div role="region" :aria-label="`${row.name} ${section.title || 'matrix'} samples`" tabindex="0" class="overflow-x-auto outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary">
              <table class="border-separate border-spacing-x-3 border-spacing-y-2 text-left">
                <thead>
                  <tr>
                    <td />
                    <th v-for="col in section.cols" :key="col" scope="col" class="text-xs font-normal text-muted">{{ col }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="matrixRow in section.rows" :key="matrixRow.value">
                    <th scope="row" class="pr-2 text-xs font-normal text-muted">{{ matrixRow.value }}</th>
                    <td v-for="cell in matrixRow.cells" :key="cell.id">
                      <UiCatalogSample :component="component" :sample-key="`${row.name}:matrix:${cell.id}`" :props="cell.props" :slot-text="entry.matrix?.slot" />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </section>

        <!-- Variants, States, Content (#1197): one template, so the three parts look alike; a part without examples is left out -->
        <section v-for="part in exampleParts" :key="part.group" :aria-label="`${row.name} ${part.title.toLowerCase()}`" class="space-y-4 py-6 first:pt-0 last:pb-0">
          <component :is="`h${headingLevel + 1}`" class="font-display text-lg text-highlighted">{{ part.title }}</component>
          <ul :style="frameStyle" :class="listClass" data-kd-sample-frame>
            <li v-for="example in part.examples" :key="example.id" class="max-w-full min-w-0 space-y-1">
              <p class="text-xs text-muted">{{ example.label ?? example.name }}</p>
              <UiCatalogSample
                :component="component" :sample-key="`${row.name}:${part.group}:${example.id}`" :state="example.state" :props="example.props" :slot-text="example.slot" :open="example.open" :trigger="example.trigger"
                :host="entry.host" :host-wide="entry.hostWide" :demo-tasks="example.demoTasks" :fixture="fixtureOf(example.fixture)" :scene="example.scene" :replay="example.replay" :inert-actions="entry.inertActions"
                :stage="entry.stage" :opens="entry.opens" :theme="entry.theme" :ground="example.ground" :at="example.at" :slots="example.slots" :actions="example.actions" :scroll-end="example.scrollEnd" :viewport="viewport"
              />
            </li>
          </ul>
        </section>
      </div>
    </PageSheet>

    <!-- the developer section (#1188): after what it is and how it looks, how to use it; Avoid and the alternatives are parts of it -->
    <section :aria-labelledby="`component-${row.name}-usage`" class="space-y-3 pt-2" data-kd-component-usage>
      <component :is="`h${headingLevel + 1}`" :id="`component-${row.name}-usage`" class="font-display text-lg text-highlighted">Usage</component>
      <UiCatalogDocText class="max-w-3xl" :text="row.usage" />
      <div class="max-w-3xl space-y-2 pt-2">
        <component :is="`h${headingLevel + 2}`" class="text-sm font-semibold text-highlighted">Avoid</component>
        <UiCatalogDocText :text="row.avoid" />
      </div>
      <div v-if="entry?.alternatives.length" class="space-y-1 pt-2">
        <component :is="`h${headingLevel + 2}`" class="text-sm font-semibold text-highlighted">Alternatives</component>
        <!-- a wrapping list with a gap, each link at least 24 px high: comma-run inline links fall below the WCAG 2.2 target size when they wrap -->
        <ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <li v-for="name in entry.alternatives" :key="name">
            <NuxtLink :to="{ path: '/ui', query: { c: name } }" class="inline-flex min-h-6 items-center text-default underline underline-offset-2">{{ name }}</NuxtLink>
          </li>
        </ul>
      </div>
    </section>
  </article>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import PageSheet from '~/components/ui/PageSheet.vue'
import UiCatalogDocText from './DocText.vue'
import UiCatalogSample from './CatalogSample.vue'
import UiCatalogSegmentedChoice from './SegmentedChoice.vue'
import type { CatalogExample } from '~/catalog/types'
import { axesInUse, buildCompactMatrix, buildMatrix, type ManifestRow } from './catalogModel'
import type { ResolvedEntry } from './useCatalog'

defineOptions({ name: 'UiCatalogComponentCard' })

const props = withDefaults(defineProps<{
  row: ManifestRow
  resolved?: ResolvedEntry
  viewport: 'desktop' | 'mobile'
  /** 2 on the page of a component, 4 under a category heading of the one-page view; the parts take the next level, the matrix strips the one after. */
  headingLevel?: 2 | 4
  /** The one-page view: start on the whole theme, so every sample of the entry is on the page. */
  full?: boolean
}>(), { headingLevel: 2, full: false })

const entry = computed(() => props.resolved?.entry)
const component = computed(() => props.resolved?.component)
const fixtureOf = (name?: string) => (name ? props.resolved?.fixtures[name] : undefined)

const values = ref<'used' | 'theme'>(props.full ? 'theme' : 'used')
const axes = computed(() => props.resolved?.axes ?? [])
const usedAxes = computed(() => axesInUse(axes.value, props.row.usedValues))
/** The switch is there only when the theme defines more than the app uses. */
const hasThemeChoice = computed(() => Boolean(entry.value?.matrix) && usedAxes.value.some((axis, index) => axis.values.length < (axes.value[index]?.values.length ?? 0)))
const matrix = computed(() => {
  if (!entry.value?.matrix) return []
  return values.value === 'theme' || !hasThemeChoice.value ? buildMatrix(axes.value, entry.value.matrix.props) : buildCompactMatrix(usedAxes.value, entry.value.matrix.props)
})

/** A named example as a part lists it: `name` is the label fallback (the id of a variant, the label of a state or content case); `state` only for a state, so a focus sample is focused for the fingerprint. */
type PartExample = CatalogExample & { name: string, state?: string }
/** The parts of named examples in sheet order (#1197): how it looks, how it reacts, what goes into it. */
const exampleParts = computed(() => {
  const e = entry.value
  if (!e) return []
  const parts: { group: 'variant' | 'state' | 'content', title: string, examples: PartExample[] }[] = [
    { group: 'variant', title: 'Variants', examples: (e.variants ?? []).map(example => ({ ...example, name: example.id })) },
    { group: 'state', title: 'States', examples: e.states.map(example => ({ ...example, name: example.state })) },
    { group: 'content', title: 'Content', examples: (e.content ?? []).map(({ case: label, ...example }) => ({ ...example, name: label })) },
  ]
  return parts.filter(part => part.examples.length > 0)
})

const consumers = computed(() => {
  const count = Object.values(props.row.usedBy).reduce((sum, n) => sum + n, 0)
  return count === 1 ? '1 file' : `${count} files`
})
/** Samples wrap side by side; menu stages share a grid of equal columns; window stages (a window crop each) stand one under the other. */
const listClass = computed(() => {
  if (entry.value?.stage === 'menu') return 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] items-start gap-6'
  if (entry.value?.stage === 'window') return 'flex flex-col gap-6'
  return 'flex flex-wrap items-start gap-x-8 gap-y-4'
})
const frameStyle = computed(() => (props.viewport === 'mobile' ? { width: '390px', maxWidth: '100%' } : undefined))
</script>
