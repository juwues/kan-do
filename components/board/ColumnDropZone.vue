<!--
@component ColumnDropZone
@kind primitive
@category layout
@description Invisible drop target in each board column, so a column with no sortable card still accepts a drop and reports which column it is.
@usage
- `<ColumnDropZone :task-status="status" :is-empty="tasks.length === 0" />`
- Rendered once per `BoardColumn`, so an empty column still accepts a drop; `useBoardDndKit.onDragEnd` reads its `data.taskStatus` for cross-column moves
@avoid
- Invisible; never a visible drop target and never outside a board column (the sortable cards, `SortableTaskWrapper`, are the visible targets)
@responsibility
- Ghost placeholder: an empty column shows it when this zone wins the collision (`collisionPriority` 0, so sortables win on non-empty columns); non-empty columns get their preview from the sortable
- A column whose only card (or stack) dnd-kit moved into another column counts as empty: it is judged by its list's DOM, not the store, and re-read whenever the list's children change during a drag
- A refused drop (the WIP limit for a card from "Erledigt", or any stack into "Jetzt") shows no ghost; a single card from "Offen" or "Wartet" over a full "Jetzt" is not refused but swaps with the running card, which shows the swap itself
- The node dnd-kit moved stays in the other column with its slot made transparent by the same `.board[data-drop-ghost]` rule as any empty target (#285), taken out of the layout when other cards remain there so they leave no gap (#393)
- Its box is whatever the list leaves over, so its size follows the list's (the board's glide holds the list at its old size while the cards move, #610); it is invisible, so the motion guard's sampler skips it (`data-frame-ignore`)
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useDroppable } from '@dnd-kit/vue'
import type { TaskStatus } from '~/types/taskStatus'
import { useBoardDragState } from '~/composables/useBoardDragState'
import { listHasItemNode } from '~/utils/columnItems'

defineOptions({ name: 'ColumnDropZone' })

const props = defineProps<{
  /** Column status this drop zone belongs to */
  taskStatus: TaskStatus
  /** Whether the column has no tasks; kept for consistency with BoardColumn usage */
  isEmpty: boolean
}>()

const element = ref<HTMLElement | null>(null)

const { isDropTarget } = useDroppable({
  id: `column-drop-zone-${props.taskStatus}`,
  element,
  data: { taskStatus: props.taskStatus },
  collisionPriority: 0,
})

const { dragState } = useBoardDragState()

/**
 * Whether the column's list holds no card or stack node right now. A DOM fact, so it is refreshed by
 * hand: when the zone becomes the drop target and, during a drag, whenever the list's children change
 * (dnd-kit moves the dragged node in or out of the list after the zone already won the collision).
 */
const listIsEmpty = ref(false)
const list = () => element.value?.parentElement ?? null
const measureList = () => {
  listIsEmpty.value = !listHasItemNode(list())
}

let observer: MutationObserver | null = null
const stopObserving = () => {
  observer?.disconnect()
  observer = null
}
const startObserving = () => {
  stopObserving()
  const target = list()
  if (!target || typeof MutationObserver === 'undefined') return
  observer = new MutationObserver(measureList)
  observer.observe(target, { childList: true })
  measureList()
}

// A drag starts long after mount, so the zone's element and its list exist when this fires
watch(() => dragState.value.isDragging, (dragging) => {
  if (dragging) startObserving()
  else stopObserving()
})
watch(isDropTarget, (isTarget) => {
  if (isTarget) measureList()
})
onBeforeUnmount(stopObserving)

// Only show ghost on empty columns — once a task lands, isEmpty becomes false
// immediately, preventing a one-frame flash where both card and ghost are visible.
const showGhost = computed(() =>
  isDropTarget.value && (props.isEmpty || listIsEmpty.value) && !dragState.value.isDropBlocked)

// Tell the board a ghost shows (#285): `.board[data-drop-ghost]` replaces the board-wide `:has(.column-drop-zone__ghost)`.
// Synchronous, so the attribute lands in the same render flush as the ghost node (one frame, no flash of the source slot).
let published = false
const publishGhost = (shown: boolean) => {
  if (shown === published) return
  published = shown
  dragState.value.ghostCount = Math.max(0, dragState.value.ghostCount + (shown ? 1 : -1))
}
watch(showGhost, publishGhost, { flush: 'sync', immediate: true })
onBeforeUnmount(() => publishGhost(false))
</script>

<template>
  <div
    ref="element"
    class="column-drop-zone"
    :data-drop-zone-status="taskStatus"
    data-frame-ignore
    aria-hidden="true"
  >
    <div v-if="showGhost" class="column-drop-zone__ghost" />
  </div>
</template>

<style scoped>
.column-drop-zone {
  /* Invisible sentinel; fills remaining space so pointer can land on it */
  flex: 1;
  min-height: 80px;
  pointer-events: auto;
}

.column-drop-zone__ghost {
  height: var(--task-card-height);
  width: min(var(--task-card-width), 100%);
  /* Shrinks on narrow columns (mobile) without overflowing; capped like the dropped card (#234) */
  max-width: min(var(--task-card-max-width), 100%);
  margin: 0 auto;
  background-color: var(--dnd-slot-bg);
  border-radius: var(--task-card-radius);
}

@media (--phone) {
  .column-drop-zone__ghost {
    height: var(--task-card-height); /* a phone card's height (8.75rem, #274) */
  }
}
</style>
