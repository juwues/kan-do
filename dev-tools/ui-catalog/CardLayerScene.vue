<!--
@component UiCatalogCardLayerScene
@description A layer the app draws over a task card (the timebox nudge, the completion burst), shown the same way on `/ui`: a fixture card in a frame with the entry's component on top of it.
@usage
- `<UiCatalogCardLayerScene :layer="TaskTimeboxNudge" :task="task" :layer-props="{ task }" />` inside the board sample host
- Rendered by `UiCatalogSample` for an example with `scene: 'card-layer'`
@responsibility
- Draw the card as a `preview` (static: it never nudges, confirms or plays a burst by itself) and the layer in the same box, so an absolutely positioned layer covers exactly the card, as in a column
- `clip` (an animation that flies out of the card, the burst): a fixed frame around the card that clips the pieces, as the board's `overflow: clip` does, so they never widen the page
- Put the layer in a wrapper (`data-kd-scene-layer`) over the card's stacking context, as the app puts it inside the card; the wrapper takes no pointer, so only the layer's own controls do. The fingerprint records the layer's own element (tests/e2e/ui-catalog.spec.ts), never this frame
- Dev only: lives under dev-tools/ui-catalog/, imported through the catalog engine only
-->
<template>
  <div :class="clip ? 'relative flex h-80 w-[min(36rem,calc(100vw-6rem))] items-center justify-center overflow-clip' : 'contents'" :data-kd-scene-clip="clip ? '' : undefined">
    <div class="relative w-(--task-card-width) max-w-(--task-card-max-width)" data-kd-scene>
      <TaskCard :task="task" preview />
      <!-- above the card's own stacking context (in the app the layer sits inside it); it takes no pointer, only the layer's controls do -->
      <div class="pointer-events-none absolute inset-0 z-(--z-card-celebrating)" data-kd-scene-layer>
        <component :is="layer" v-bind="layerProps" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Component } from 'vue'
import TaskCard from '~/components/task/TaskCard.vue'
import type { Task } from '~/types/task'

defineOptions({ name: 'UiCatalogCardLayerScene' })

withDefaults(defineProps<{
  /** The component drawn over the card. */
  layer: Component
  /** The card's task. */
  task: Task
  layerProps?: Record<string, unknown>
  clip?: boolean
}>(), { layerProps: () => ({}), clip: false })
</script>
