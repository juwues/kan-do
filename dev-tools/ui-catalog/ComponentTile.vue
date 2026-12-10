<!--
@component UiCatalogComponentTile
@description One component on an overview of `/ui` (kd#127): a small live preview, its name, what it is and a link to its page.
@usage <UiCatalogComponentTile :row="row" :resolved="resolved[row.name]" /> inside a list (it renders an `li`)
@responsibility
- Show one sample of the entry (`tilePreview`: the default cell of a library matrix, else the first variant or state) at full scale on white (#1151: a chip or a checkbox at 75 % was hard to read, and most kit components live on a white sheet), clipped and inert: a tile is a picture of the component, its page is where it is used
- The tile is a white card on the paper with the page sheets' resting shadow (`--shadow-task`); hover and keyboard focus draw a ring, never a second shadow
- Nothing in the preview takes pointer events, whatever a component sets on its own parts: a clipped control still has a box outside the tile, and axe (and a pointer) would find it over the links around it
- A `hostWide` entry (#1163, the Notion setup flow) shows the top left of its 44 rem frame at full scale, cropped by the tile like an overlay, never the middle of it
- An overlay entry (`stage`, #1154, D1 "3B") shows its first example's overlay alone: the panel or menu pinned top left at full scale on white, cropped by the tile, no ground or scrim (the stage's tile form); never a kind word
- A component without a sample shows its kind in the preview area instead, so every tile has the same shape
- The name is the link; it stretches over the whole tile, so the tile is one target and reads as one link in a screen reader. The link's own box is 24 px high: axe measures that box, not the stretched area (WCAG 2.2 target size)
- Chrome of the dev tool: English, light only, semantic tokens
-->
<template>
  <li class="relative flex min-w-0 flex-col overflow-hidden rounded-lg bg-default shadow-(--shadow-task) ring-1 ring-transparent focus-within:ring-inverted hover:ring-accented" :data-kd-tile="row.name">
    <div class="tile-preview relative flex h-34 items-center justify-center overflow-hidden border-b border-default bg-default p-3" aria-hidden="true" inert>
      <UiCatalogSample
        v-if="preview && component && resolved?.entry.stage"
        :component="component" :sample-key="`${row.name}:${preview.group}:${preview.example.id}`" :props="preview.example.props" :host="resolved.entry.host"
        :demo-tasks="preview.example.demoTasks" :fixture="preview.example.fixture ? resolved.fixtures[preview.example.fixture] : undefined"
        :stage="resolved.entry.stage" :opens="resolved.entry.opens" :theme="resolved.entry.theme" :ground="preview.example.ground" :at="preview.example.at" :slots="preview.example.slots" :actions="preview.example.actions"
        preview
      />
      <div v-else-if="preview && component" class="pointer-events-none flex max-h-full max-w-full" :class="resolved?.entry.hostWide ? 'self-start' : 'items-center justify-center'">
        <UiCatalogSample
          :component="component" :sample-key="`${row.name}:${preview.group}:${preview.example.id}`" :props="preview.example.props" :slot-text="preview.example.slot" :open="preview.example.open"
          :trigger="preview.example.trigger" :host="resolved?.entry.host" :host-wide="resolved?.entry.hostWide" :demo-tasks="preview.example.demoTasks" :fixture="preview.example.fixture ? resolved?.fixtures[preview.example.fixture] : undefined" preview
        />
      </div>
      <span v-else class="text-sm text-muted">{{ row.kind }}</span>
    </div>
    <div class="min-w-0 space-y-0.5 p-3">
      <NuxtLink :to="{ path: '/ui', query: { c: row.name } }" class="block min-h-6 truncate font-mono text-sm/6 text-highlighted after:absolute after:inset-0 focus-visible:outline-none">
        {{ row.name }}
      </NuxtLink>
      <p class="line-clamp-2 text-xs text-muted">{{ row.description }}</p>
    </div>
  </li>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import UiCatalogSample from './CatalogSample.vue'
import { tilePreview } from './catalogNav'
import type { ManifestRow } from './catalogModel'
import type { ResolvedEntry } from './useCatalog'

defineOptions({ name: 'UiCatalogComponentTile' })

const props = defineProps<{
  row: ManifestRow
  resolved?: ResolvedEntry
}>()

const component = computed(() => props.resolved?.component)
const preview = computed(() => (props.resolved?.error ? undefined : tilePreview(props.resolved?.entry, props.resolved?.axes ?? [])))
</script>

<style scoped>
/* A picture, not a control: a component that re-enables pointer events on a part (a card, a chip) must not win here */
.tile-preview :deep(*) {
  pointer-events: none !important;
}
</style>
