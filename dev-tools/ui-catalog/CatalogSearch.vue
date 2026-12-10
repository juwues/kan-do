<!--
@component UiCatalogSearch
@description The search field of `/ui` (#1153) with its quick results right under it: up to four hits each for Kit, Feature parts and Tokens, and a last row that opens every result on its own page (`?q=`).
@usage <UiCatalogSearch :manifest="manifest" /> in the top bar of `pages/ui.vue`
@responsibility
- Typing never changes the page under the panel: a hit or the last row navigates, nothing else does
- An ARIA combobox: the input owns a listbox (`aria-controls`, `aria-expanded`, `aria-activedescendant`); ↑/↓ move through the hits and the "Show all" row and wrap, Enter opens the highlighted row, Esc, a click outside, the focus leaving the search (Tab) and a route change close the panel; the rows are options, not tab stops, and a press on the panel keeps the focus in the field
- Nothing matched: the panel says so in a status line outside the listbox (a listbox without an option is invalid), and the combobox reads collapsed
- `/` focuses the field from anywhere outside a field and without a modifier key (the hint shows from `sm`; on a phone the field is short and the key is rare)
- The field shows the query of the full results page, so it can be refined there
- Pattern: search the catalog, new (a combobox with a results listbox; the app's own search is the command palette, a different job)
- Chrome of the dev tool: English, light only
-->
<template>
  <div ref="root" class="relative w-full" @focusout="onFocusOut">
    <label class="flex min-h-(--field-h) items-center gap-2 rounded-md border border-default bg-default px-2 focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-primary">
      <UIcon name="i-ph-magnifying-glass" class="size-4 shrink-0 text-muted" />
      <span class="sr-only">Search components and tokens</span>
      <input
        ref="input"
        v-model="text"
        type="text"
        role="combobox"
        autocomplete="off"
        spellcheck="false"
        aria-autocomplete="list"
        :aria-expanded="open && results.total > 0"
        :aria-controls="LISTBOX_ID"
        :aria-activedescendant="open && rows[active] ? rowId(active) : undefined"
        placeholder="Search"
        class="min-h-8 w-full min-w-0 bg-transparent text-sm text-default outline-none placeholder:text-muted"
        @focus="open = hasText"
        @keydown.down.prevent="move(1)"
        @keydown.up.prevent="move(-1)"
        @keydown.enter.prevent="choose(active)"
        @keydown.esc="close"
      >
      <UKbd value="/" class="shrink-0 max-sm:hidden" aria-hidden="true" />
    </label>

    <div
      v-show="open"
      class="absolute inset-x-0 top-full z-(--z-popover) mt-1 max-h-[70dvh] overflow-y-auto rounded-lg bg-default p-1.5 shadow-(--shadow-overlay) ring-1 ring-default"
      @mousedown.prevent
    >
      <p v-if="results.total === 0" role="status" class="p-3 text-sm text-muted">Nothing matches “{{ text.trim() }}”.</p>
      <div v-show="results.total > 0" :id="LISTBOX_ID" role="listbox" aria-label="Search results">
        <div v-for="group in results.groups" :key="group.id" role="group" :aria-labelledby="`${LISTBOX_ID}-${group.id}`">
          <p :id="`${LISTBOX_ID}-${group.id}`" class="flex justify-between px-3 pt-2 pb-1 text-xs font-medium text-muted">
            <span>{{ group.label }}</span><span aria-hidden="true">{{ group.total }}</span>
          </p>
          <div
            v-for="hit in group.hits"
            :id="rowId(indexOf(hit.id))"
            :key="hit.id"
            role="option"
            :aria-selected="active === indexOf(hit.id)"
            class="cursor-pointer rounded-md px-3 py-1.5"
            :class="active === indexOf(hit.id) ? 'bg-accented' : ''"
            @pointermove="active = indexOf(hit.id)"
            @click="choose(indexOf(hit.id))"
          >
            <span class="block truncate font-mono text-sm text-highlighted">{{ hit.label }}</span>
            <span class="block truncate text-xs text-muted">{{ hit.sub }}</span>
          </div>
        </div>
        <div
          v-if="results.total > 0"
          :id="rowId(hits.length)"
          role="option"
          :aria-selected="active === hits.length"
          class="mt-1 flex min-h-8 cursor-pointer items-center justify-between gap-2 rounded-md border-t border-default px-3 py-2 text-sm text-default"
          :class="active === hits.length ? 'bg-accented' : ''"
          @pointermove="active = hits.length"
          @click="choose(hits.length)"
        >
          <span class="min-w-0 truncate">Show all {{ results.total }} results for “{{ text.trim() }}”</span>
          <UIcon :name="ICONS.goOn" class="size-4 shrink-0" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { navigateTo, useRoute } from '#imports'
import { ICONS } from '~/lib/icons'
import type { ManifestRow } from './catalogModel'
import { searchCatalog } from './searchModel'
import { tokenRefs } from './tokenCatalog'

defineOptions({ name: 'UiCatalogSearch' })

const props = defineProps<{ manifest: ManifestRow[] }>()

const LISTBOX_ID = 'ui-catalog-search-results'
const QUICK_PER_GROUP = 4

const route = useRoute()
const root = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const routeQuery = () => (typeof route.query.q === 'string' ? route.query.q : '')
const text = ref(routeQuery())
const open = ref(false)
const active = ref(0)

const hasText = computed(() => text.value.trim().length > 0)
const results = computed(() => searchCatalog(text.value, props.manifest, tokenRefs, QUICK_PER_GROUP))
const hits = computed(() => results.value.groups.flatMap(group => group.hits))
/** The rows in key order: every hit, then "Show all" (only when something matched). */
const rows = computed(() => (results.value.total > 0 ? [...hits.value.map(hit => hit.query), { q: text.value.trim() }] : []))
const indexOf = (id: string) => hits.value.findIndex(hit => hit.id === id)
const rowId = (index: number) => `${LISTBOX_ID}-row-${index}`

watch(text, () => {
  open.value = hasText.value
  active.value = 0
})
// A new place closes the panel; the full results page shows its query in the field
watch(() => route.fullPath, () => {
  open.value = false
  text.value = routeQuery()
})

function move(step: number) {
  if (!hasText.value) return
  open.value = true
  const count = rows.value.length
  if (count > 0) active.value = (active.value + step + count) % count
}

function choose(index: number) {
  const query = rows.value[index]
  if (!open.value || !query) return
  open.value = false
  input.value?.blur()
  navigateTo({ path: '/ui', query })
}

function close() {
  open.value = false
}

/** `/` from anywhere but a field focuses the search, like the docs sites it is copied from. */
function onKey(event: KeyboardEvent) {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
  const target = event.target as HTMLElement | null
  if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
  event.preventDefault()
  input.value?.focus()
}

/** Tab (or any focus move) out of the search closes the panel; a press on the panel never takes the focus (mousedown.prevent). */
function onFocusOut(event: FocusEvent) {
  if (!root.value?.contains(event.relatedTarget as Node | null)) open.value = false
}

function onPointer(event: PointerEvent) {
  if (root.value && !root.value.contains(event.target as Node)) open.value = false
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('pointerdown', onPointer)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('pointerdown', onPointer)
})
</script>
