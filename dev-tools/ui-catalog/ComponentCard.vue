<!--
@component UiCatalogComponentCard
@description One component on `/ui`: its identity (name, description, labelled details, the jump row), its live samples on one white sheet, then the developer section (Usage with Avoid, Related and Behaviour; the API). The page of a component, and one block of the one-page view.
@usage
- `<UiCatalogComponentCard :row="row" :resolved="resolved[row.name]" :viewport="viewport" :heading-level="2" />`
@responsibility
- Print the texts of the manifest row (doc block, or the entry of a Nuxt UI component) and never type one of them again, flat on the paper
- Parts in reading order (#1188): identity (the name as a sans heading, never monospace; the description right under it; a `dl` of Kind, Used in, Lives on and File or Library (the long path last, so a phone wraps only it), no middle-dot line; the tier is left out, the breadcrumb and group headings say it), the sheet, then Usage with Avoid, Related and Behaviour as its sub-parts, then API; `@usage`/`@avoid` render through `UiCatalogDocText` (`- ` bullets, backtick code; a component named there links to its page, #1193); Related lists the entry's `alternatives` that Avoid does not name (kit entries have none, a test keeps them in step), and only then
- On a component's own page an "On this page" row under the details links the parts it shows (#1195; Content of #1197 too): a click scrolls the part's heading under the sticky bar and focuses it in place, never through the router (its scroll behaviour sends a hash to the top), and opens Behaviour first; the page order stays (user, D1 on #1188)
- "Used in" is a disclosure (#1194): the consumer files (`usedIn`) open as a labelled full-width list under the details that scrolls in its own box (two columns from nine files), a file that is a component linked to its page; "Lives on" names the entry's `screen`, else for a feature part the screens its consumers lead up to (`screensOf`, at most three, nearest first); a kit component lives everywhere and gets none. A row without an entry names those screens in its no-preview note instead (said once)
- A Nuxt UI row links "Nuxt UI" to its docs page (`nuxtUiDocsUrl`, a new tab); the API part (#1196) shows the props, v-models, events and slots `scripts/component-api.mjs` reads from an app component's SFC, as tables that scroll in their own focusable region, types and defaults as written in the source; a type a macro names that is declared elsewhere is named, never guessed, and a file that cannot be read shows the error in its API part; a library row points to its docs. Only on a component's own page: the one-page view is the look sheet, and its ready time has a budget
- Behaviour (#1198) is a native `details`, closed on load: `@accessibility` first, then the `@responsibility` bullets as written (maintainer notes with their issue ids, hence folded); its content renders only once opened
- The one-page view (`headingLevel` 4) keeps the plain parts: "Used in" is a count, no jump row, Behaviour or API; it is the look sheet, and every card there is mounted at once under a ready-time budget (#1183)
- States show how the component reacts (disabled, loading, error, focus, selected, open), Content what goes into it (long German copy, an icon alone, no content, #1197), so a look check finds every focus ring in one part and the stress cases in another
- Every view of the component sits on one `PageSheet` (`data-kd-component-sheet`): Values, Theme matrix, Variants, States, Content, each a part under its own heading, split by a hairline (DESIGN.md "Sheets on a desk": one concern is one sheet); a part with nothing to show is left out; a render error shows inside the sheet, an entry without samples shows its note flat and no sheet
- An overlay entry (`stage`, #1154) shows each example open on its own stage (UiCatalogOverlayStage) inside its Variants, States or Content part, never a part of its own: menu stages side by side, window stages one under the other
- Accepted exception (#1151, user 2026-12-10): card-shaped samples (TaskCard, the dialogs and menus of the overlay stages, the `PageSheet` sections of /settings/data, #1162, the `GithubTokenRow` sheet and the Notion setup flow's shell, #1163; the stand-in board and footer frame of #1164) sit on this sheet, against "never a sheet on a sheet": the sheet is a catalog stage, not app UI, so a sample is judged on white, where most kit components live. Not a DESIGN.md rule; it holds for `/ui` alone
- A library matrix shows the values the app uses first (`usedValues` of the manifest plus the theme default, compact: one grid and a strip per further axis); "Whole theme" shows every combination. `full` (the one-page view, which the fingerprint spec reads) starts on the whole theme
- Each named example, and each theme matrix as a whole (one line per cell shown), has a closed "Code" disclosure (UiCatalogSampleCode, #1205) with the tag generated from the entry (`sampleCode.ts`); a component's own page only, like Behaviour
- A component without samples says why (`sampleNote`) or that it has no entry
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
          <!-- a disclosure (#1194): the files open as a full-width list under the details, so the row of facts never reflows around them -->
          <dd v-if="headingLevel !== 2" class="text-default">{{ consumers }}</dd>
          <dd v-else>
            <button
              type="button"
              class="inline-flex min-h-6 items-center gap-1 rounded-sm text-default underline underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
              :aria-expanded="showConsumers"
              :aria-controls="`component-${row.name}-consumers`"
              data-kd-consumers-toggle
              @click="showConsumers = !showConsumers"
            >
              {{ consumers }}
              <UIcon name="i-ph-caret-down" class="size-4 shrink-0 text-muted transition-transform motion-reduce:transition-none" :class="showConsumers ? 'rotate-180' : ''" aria-hidden="true" />
            </button>
          </dd>
        </div>
        <!-- without an entry the note under the details names the screens: said once -->
        <div v-if="entry && screens.length">
          <dt class="text-xs text-muted">Lives on</dt>
          <dd class="flex flex-wrap items-center gap-x-3" data-kd-lives-on>
            <template v-for="screen in screens.slice(0, MAX_SCREENS)" :key="screen.label">
              <NuxtLink v-if="screen.to" :to="screen.to" class="inline-flex min-h-6 items-center font-mono text-xs text-default underline underline-offset-2">{{ screen.label }}</NuxtLink>
              <span v-else class="inline-flex min-h-6 items-center text-xs text-default" :class="screen.label.startsWith('/') ? 'font-mono' : ''">{{ screen.label }}</span>
            </template>
            <span v-if="screens.length > MAX_SCREENS" class="text-xs text-muted">and {{ screens.length - MAX_SCREENS }} more</span>
          </dd>
        </div>
        <div class="min-w-0">
          <dt class="text-xs text-muted">{{ row.source === 'nuxt-ui' ? 'Library' : 'File' }}</dt>
          <dd v-if="row.source === 'nuxt-ui'">
            <a :href="docsUrl" target="_blank" rel="noopener" class="inline-flex min-h-6 items-center gap-1 text-default underline underline-offset-2" data-kd-library-docs>
              Nuxt UI<UIcon :name="ICONS.external" class="size-4 shrink-0 text-muted" aria-hidden="true" /><span class="sr-only"> docs of {{ row.name }} (opens in a new tab)</span>
            </a>
          </dd>
          <dd v-else class="font-mono text-xs break-all text-default">{{ row.path }}</dd>
        </div>
      </dl>
      <div v-if="showConsumers" :id="`component-${row.name}-consumers`" class="max-w-3xl space-y-1" data-kd-consumers>
        <p class="text-xs text-muted">Used in {{ consumers }}</p>
        <!-- a long list scrolls in its own box, so the jump row and the sheet stay near -->
        <ul
          class="grid max-h-60 gap-x-8 overflow-y-auto text-xs outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
          :class="consumerFiles.length > 8 ? 'sm:grid-cols-2' : ''"
          :aria-label="`Files that use ${row.name}`"
          tabindex="0"
        >
          <li v-for="file in consumerFiles" :key="file.path" class="min-w-0">
            <NuxtLink v-if="file.name" :to="{ path: '/ui', query: { c: file.name } }" class="inline-flex min-h-6 items-center font-mono break-all text-default underline underline-offset-2">{{ file.path }}</NuxtLink>
            <span v-else class="inline-flex min-h-6 items-center font-mono break-all text-default">{{ file.path }}</span>
          </li>
        </ul>
      </div>
      <!-- local wayfinding (#1195): the parts of a long page, on its first screen; the page order stays identity, sheet, developer section (D1 on #1188) -->
      <nav v-if="headingLevel === 2 && jumps.length > 1" aria-label="On this page" class="flex flex-wrap items-baseline gap-x-4 gap-y-1 pt-1 text-sm" data-kd-on-this-page>
        <span class="text-xs text-muted" aria-hidden="true">On this page</span>
        <ul class="flex flex-wrap gap-x-4 gap-y-1">
          <li v-for="jump in jumps" :key="jump.id">
            <a :href="`#${jump.id}`" class="inline-flex min-h-6 min-w-6 items-center justify-center text-default underline underline-offset-2" @click.prevent="jumpTo(jump.id)">{{ jump.label }}</a>
          </li>
        </ul>
      </nav>
    </header>

    <p v-if="!entry" class="max-w-2xl text-sm text-muted" data-testid="catalog-no-entry">
      <template v-if="screens.length">
        No isolated preview: see it on
        <template v-for="(screen, index) in screens.slice(0, MAX_SCREENS)" :key="screen.label">
          <NuxtLink v-if="screen.to" :to="screen.to" class="inline-flex min-h-6 items-center font-mono text-xs text-default underline underline-offset-2">{{ screen.label }}</NuxtLink><span v-else :class="screen.label.startsWith('/') ? 'font-mono text-xs text-default' : 'text-default'">{{ screen.label }}</span><template v-if="index < Math.min(screens.length, MAX_SCREENS) - 1">, </template>
        </template>.
      </template>
      <template v-else>No isolated preview, and no screen of the app renders it.</template>
    </p>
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
          <component :is="`h${headingLevel + 1}`" :id="`component-${row.name}-matrix`" tabindex="-1" :class="PART_HEADING">Theme matrix</component>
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
          <!-- the code of every cell shown (#1205): one line each, the grid's order; a component's own page only -->
          <div v-if="headingLevel === 2" :style="frameStyle">
            <UiCatalogSampleCode :label="`${row.name} matrix`" :code="() => matrixCode(row.name, matrix, entry?.matrix?.slot)" />
          </div>
        </section>

        <!-- Variants, States, Content (#1197): one template, so the three parts look alike; a part without examples is left out -->
        <section v-for="part in exampleParts" :key="part.group" :aria-label="`${row.name} ${part.title.toLowerCase()}`" class="space-y-4 py-6 first:pt-0 last:pb-0">
          <component :is="`h${headingLevel + 1}`" :id="`component-${row.name}-${part.title.toLowerCase()}`" tabindex="-1" :class="PART_HEADING">{{ part.title }}</component>
          <ul :style="frameStyle" :class="listClass" data-kd-sample-frame>
            <li v-for="example in part.examples" :key="example.id" class="max-w-full min-w-0 space-y-1">
              <p class="text-xs text-muted">{{ example.label ?? example.name }}</p>
              <UiCatalogSample
                :component="component" :sample-key="`${row.name}:${part.group}:${example.id}`" :state="example.state" :props="example.props" :slot-text="example.slot" :open="example.open" :trigger="example.trigger"
                :host="entry.host" :host-wide="entry.hostWide" :demo-tasks="example.demoTasks" :fixture="fixtureOf(example.fixture)" :scene="example.scene" :replay="example.replay" :inert-actions="entry.inertActions"
                :stage="entry.stage" :opens="entry.opens" :theme="entry.theme" :ground="example.ground" :at="example.at" :slots="example.slots" :actions="example.actions" :scroll-end="example.scrollEnd" :viewport="viewport"
              />
              <UiCatalogSampleCode v-if="headingLevel === 2" :label="`${row.name} ${example.label ?? example.name}`" :code="() => sampleCode(row.name, example, codeContext)" />
            </li>
          </ul>
        </section>
      </div>
    </PageSheet>

    <!-- the developer section (#1188): after what it is and how it looks, how to use it; Avoid and the related components are parts of it -->
    <section :aria-labelledby="`component-${row.name}-usage`" class="space-y-3 pt-2" data-kd-component-usage>
      <component :is="`h${headingLevel + 1}`" :id="`component-${row.name}-usage`" tabindex="-1" :class="PART_HEADING">Usage</component>
      <UiCatalogDocText class="max-w-3xl" :text="row.usage" :names="componentNames" :self="row.name" />
      <div class="max-w-3xl space-y-2 pt-2">
        <component :is="`h${headingLevel + 2}`" :id="`component-${row.name}-avoid`" tabindex="-1" :class="SUB_HEADING">Avoid</component>
        <UiCatalogDocText :text="row.avoid" :names="componentNames" :self="row.name" />
      </div>
      <div v-if="related.length" class="space-y-1 pt-2">
        <component :is="`h${headingLevel + 2}`" :id="`component-${row.name}-related`" tabindex="-1" :class="SUB_HEADING">Related</component>
        <!-- a wrapping list with a gap, each link at least 24 px high: comma-run inline links fall below the WCAG 2.2 target size when they wrap -->
        <ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <li v-for="name in related" :key="name">
            <NuxtLink :to="{ path: '/ui', query: { c: name } }" class="inline-flex min-h-6 items-center text-default underline underline-offset-2">{{ name }}</NuxtLink>
          </li>
        </ul>
      </div>
      <!-- behaviour and accessibility (#1198): the doc block's notes as written, for maintainers first, so they start folded -->
      <details v-if="headingLevel === 2 && hasBehaviour" :id="`component-${row.name}-behaviour`" ref="behaviour" class="group max-w-3xl scroll-mt-20 pt-2" data-kd-component-behaviour @toggle="behaviourOpen = ($event.target as HTMLDetailsElement).open">
        <summary class="inline-flex min-h-6 cursor-pointer list-none items-center gap-1 rounded-sm text-sm font-semibold text-highlighted underline underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
          Behaviour
          <UIcon name="i-ph-caret-down" class="size-4 shrink-0 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
        </summary>
        <!-- rendered only when open: the one-page view holds every card at once and its ready time has a budget -->
        <div v-if="behaviourOpen" class="space-y-3 pt-2">
          <div v-if="row.accessibility" class="space-y-1">
            <p class="text-xs text-muted">Accessibility</p>
            <UiCatalogDocText :text="row.accessibility" />
          </div>
          <UiCatalogDocText v-if="row.responsibility.length" :text="responsibility" />
        </div>
      </details>
    </section>

    <!-- the API (#1196): generated from the SFC at manifest time; a library entry points to its docs. A component's own page only: the one-page view is the look sheet, and its ready time has a budget -->
    <section v-if="headingLevel === 2" :aria-labelledby="`component-${row.name}-api`" class="space-y-3 pt-2" data-kd-component-api>
      <component :is="`h${headingLevel + 1}`" :id="`component-${row.name}-api`" tabindex="-1" :class="PART_HEADING">API</component>
      <p v-if="row.source === 'nuxt-ui'" class="max-w-3xl text-sm text-default">
        Props, slots and events are in the
        <a :href="docsUrl" target="_blank" rel="noopener" class="inline-flex min-h-6 items-center gap-1 underline underline-offset-2">Nuxt UI docs of {{ row.name }}<UIcon :name="ICONS.external" class="size-4 shrink-0 text-muted" aria-hidden="true" /><span class="sr-only"> (opens in a new tab)</span></a>.
      </p>
      <template v-else-if="api">
        <p v-if="api.error" role="alert" class="max-w-3xl text-sm text-error">Could not read the API: {{ api.error }}</p>
        <p v-if="api.unresolved" class="max-w-3xl text-sm text-muted" data-kd-api-unresolved>
          Declared elsewhere, so not listed here: <code :class="CODE">{{ api.unresolved }}</code>. See the file.
        </p>
        <p v-if="apiEmpty" class="text-sm text-muted">No props, events or slots.</p>
        <div v-for="table in apiTables" :key="table.title" class="space-y-1">
          <component :is="`h${headingLevel + 2}`" :class="SUB_HEADING">{{ table.title }}</component>
          <div role="region" :aria-label="`${row.name} ${table.title}`" tabindex="0" class="overflow-x-auto outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary">
            <!-- a phone wraps the cells instead of hiding the description to the right; from sm on the table keeps a readable width and scrolls -->
            <table class="w-full text-left text-sm sm:min-w-xl">
              <thead>
                <tr class="border-b border-default">
                  <th v-for="column in table.columns" :key="column" scope="col" class="py-1.5 pr-4 text-xs font-normal text-muted">{{ column }}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr v-for="line in table.rows" :key="line.name" class="align-top">
                  <th scope="row" class="py-1.5 pr-4 font-normal whitespace-nowrap">
                    <code class="font-mono text-xs text-highlighted">{{ line.name }}</code><span v-if="line.required" class="ml-1.5 text-xs text-muted">required</span>
                  </th>
                  <td v-for="(cell, index) in line.cells" :key="index" class="py-1.5 pr-4" :class="cell.code ? 'font-mono text-xs wrap-anywhere text-default' : 'text-default'">{{ cell.text || '–' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </section>
  </article>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import PageSheet from '~/components/ui/PageSheet.vue'
import { ICONS } from '~/lib/icons'
import UiCatalogDocText from './DocText.vue'
import { linkedNames } from '../../scripts/doc-text.mjs'
import UiCatalogSample from './CatalogSample.vue'
import UiCatalogSegmentedChoice from './SegmentedChoice.vue'
import UiCatalogSampleCode from './SampleCode.vue'
import { matrixCode, sampleCode } from './sampleCode'
import type { CatalogExample } from '~/catalog/types'
import { axesInUse, buildCompactMatrix, buildMatrix, nuxtUiDocsUrl, type ManifestRow } from './catalogModel'
import { screensOf } from './catalogNav'
import { useCatalog, type ResolvedEntry } from './useCatalog'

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
/** How the entry renders its examples, for the code of each (#1205): a stage's slots and trigger, the board host's missing slot. */
const codeContext = computed(() => ({ stage: entry.value?.stage, opens: entry.value?.opens, host: entry.value?.host }))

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

const consumers = computed(() => (props.row.usedIn.length === 1 ? '1 file' : `${props.row.usedIn.length} files`))

const { manifest } = useCatalog()
/** The consumer files open under the details (#1194); a file that is a component links to its page. */
const showConsumers = ref(false)
/** Every component name of the manifest: the names Usage and Avoid link (#1193). */
const componentNames = computed(() => new Set(manifest.map(candidate => candidate.name)))
/**
 * The entry's alternatives that Avoid does not name (#1193): Avoid links its neighbours in the sentence that says when to
 * use them, so only a neighbour it leaves out needs a list of its own.
 */
const avoidNames = computed(() => linkedNames(props.row.avoid, componentNames.value, props.row.name))
const related = computed(() => (entry.value?.alternatives ?? []).filter(name => !avoidNames.value.has(name)))
const consumerFiles = computed(() => props.row.usedIn.map(path => ({ path, name: manifest.find(candidate => candidate.path === path)?.name })))

/** At most this many screens are named; the rest is a count. */
const MAX_SCREENS = 3
/**
 * Where the component can be seen (#1194): the entry's `screen`, else, for a feature part and for a row without an entry,
 * the screens its consumers lead up to (`screensOf`). A kit component lives everywhere: no list for it.
 */
const screens = computed(() => {
  if (entry.value?.screen) return [{ label: entry.value.screen, to: entry.value.screen }]
  return props.row.tier === 'feature' || !entry.value ? screensOf(props.row, manifest) : []
})
const docsUrl = computed(() => nuxtUiDocsUrl(props.row.name))

const PART_HEADING = 'font-display text-lg text-highlighted outline-none scroll-mt-20'
const SUB_HEADING = 'text-sm font-semibold text-highlighted outline-none scroll-mt-20'
const CODE = 'rounded-sm bg-(--fill-on-canvas) px-1 py-px font-mono text-xs text-highlighted'

/** The `@responsibility` bullets as doc text, so backticks read as code (#1198). */
const responsibility = computed(() => props.row.responsibility.map(item => `- ${item}`).join('\n'))
const hasBehaviour = computed(() => props.row.responsibility.length > 0 || Boolean(props.row.accessibility))
const behaviour = ref<HTMLDetailsElement | null>(null)
const behaviourOpen = ref(false)

const api = computed(() => props.row.api)
const apiEmpty = computed(() => !api.value?.unresolved && !api.value?.error && apiTables.value.length === 0)
/** The tables of the API part (#1196): only the ones with rows; types and defaults are source text, so monospace. */
const apiTables = computed(() => {
  const value = api.value
  if (!value) return []
  const code = (text: string) => ({ text, code: true })
  const prose = (text: string) => ({ text, code: false })
  return [
    { title: 'Props', columns: ['Prop', 'Type', 'Default', 'Description'], rows: value.props.map(prop => ({ name: prop.name, required: prop.required, cells: [code(prop.type), code(prop.default), prose(prop.description)] })) },
    { title: 'v-model', columns: ['Model', 'Type', 'Default'], rows: value.models.map(model => ({ name: model.name === 'modelValue' ? 'v-model' : `v-model:${model.name}`, required: model.required, cells: [code(model.type), code(model.default)] })) },
    { title: 'Events', columns: ['Event', 'Payload', 'Description'], rows: value.emits.map(emit => ({ name: emit.name, required: false, cells: [code(emit.payload), prose(emit.description)] })) },
    { title: 'Slots', columns: ['Slot', 'Slot props'], rows: value.slots.map(slot => ({ name: slot.name, required: false, cells: [code(slot.props)] })) },
  ].filter(table => table.rows.length > 0)
})

/** The parts of the page in reading order, for the jump row (#1195); each only when the page shows it. */
const jumps = computed(() => {
  const id = (part: string) => `component-${props.row.name}-${part}`
  const sheet = entry.value && !entry.value.sampleNote && component.value && !props.resolved?.error
  return [
    sheet && matrix.value.length ? { id: id('matrix'), label: 'Theme matrix' } : null,
    ...(sheet ? exampleParts.value.map(part => ({ id: id(part.title.toLowerCase()), label: part.title })) : []),
    { id: id('usage'), label: 'Usage' },
    { id: id('avoid'), label: 'Avoid' },
    related.value.length ? { id: id('related'), label: 'Related' } : null,
    hasBehaviour.value ? { id: id('behaviour'), label: 'Behaviour' } : null,
    { id: id('api'), label: 'API' },
  ].filter((jump): jump is { id: string, label: string } => jump !== null)
})

/**
 * A jump in place: the part's heading to the top under the sticky bar, the focus on it, the address unchanged (a hash
 * would go through the router, whose scroll behaviour sends a navigation to the top). Behaviour opens first.
 */
async function jumpTo(id: string) {
  const details = behaviour.value
  if (details && details.id === id) {
    details.open = true
    behaviourOpen.value = true
    await nextTick()
    details.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true })
    details.scrollIntoView({ block: 'start' })
    return
  }
  const target = document.getElementById(id)
  if (!target) return
  target.scrollIntoView({ block: 'start' })
  target.focus({ preventScroll: true })
}
/** Samples wrap side by side; menu stages share a grid of equal columns; window stages (a window crop each) stand one under the other. */
const listClass = computed(() => {
  if (entry.value?.stage === 'menu') return 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] items-start gap-6'
  if (entry.value?.stage === 'window') return 'flex flex-col gap-6'
  return 'flex flex-wrap items-start gap-x-8 gap-y-4'
})
const frameStyle = computed(() => (props.viewport === 'mobile' ? { width: '390px', maxWidth: '100%' } : undefined))
</script>
