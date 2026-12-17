<!--
@component SubtaskRow
@kind component
@category input
@description One row of a task checklist of sub tasks: tick, rename in place, delete, and move by its handle.
@usage
- `<SubtaskRow :row="row" :index="index" @toggle="…" @rename="…" @remove="…" @step="…" />` inside the list of SubtaskChecklist and its `DragDropProvider`
@avoid
- Only a row of SubtaskChecklist
- Not a task (TaskCard)
- Not a settings list row (ListRow)
- Not the next step on the card (TaskCardNextStep)
@responsibility
- Order in the tab order: handle, checkbox, title, delete button. Desktop with a mouse: the handle takes no room in the row, it stands in the gutter left of it (so the checkbox starts on the tab bar's left edge) and the row's content is checkbox, title, delete button
- The checkbox is named by the row's title; a ticked row stays where it is, its title struck and muted
- The title is edited in place (InlineEditable, required: an empty title is not saved and the old one comes back)
- Delete acts at once (the checklist shows the undo toast); the button is named "„{title}“ löschen"
- Handle: drags the row with a pointer or a finger (`useSubtaskSortable`); with the keyboard Arrow up and Arrow down on it move the row one place (`step`), no lift and drop mode. It is named "„{title}“ verschieben"
- Desktop with a mouse: handle (in the gutter) and delete button show on hover and while anything in the row has focus (`.subtask-row__quiet`, task-detail.css), so the keyboard always reaches them. Phone width and touch: the handle stays in the row's flow, both always visible, the row is 44 px high
-->
<template>
  <li
    ref="rowEl"
    class="subtask-row"
    :class="{ 'subtask-row--dragging': isDragSource }"
    :data-subtask-id="row.id"
    :data-done="row.done ? '' : undefined"
    data-testid="subtask-row"
  >
    <UButton
      ref="handleEl"
      class="subtask-row__quiet subtask-row__handle"
      color="neutral"
      variant="ghost"
      square
      icon="i-lucide-grip-vertical"
      :aria-label="t('task.subtasks.move', { title: row.title })"
      aria-keyshortcuts="ArrowUp ArrowDown"
      data-testid="subtask-handle"
      @keydown.up.prevent="emit('step', -1)"
      @keydown.down.prevent="emit('step', 1)"
    />
    <!-- The label is the checkbox's hit area: 44 x 44 px on a phone and on touch (task-detail.css) -->
    <label class="subtask-row__check">
      <UCheckbox
        :model-value="row.done"
        :aria-label="row.title"
        data-testid="subtask-check"
        @update:model-value="(on: boolean | 'indeterminate') => emit('toggle', on === true)"
      />
    </label>
    <InlineEditable
      data-private
      :model-value="row.title"
      :label="t('task.subtasks.rowLabel')"
      required
      class="min-w-0 flex-1"
      :display-class="row.done ? 'text-muted line-through' : undefined"
      @save="(value) => emit('rename', String(value ?? ''))"
    />
    <UButton
      class="subtask-row__quiet"
      color="error"
      variant="soft"
      :icon="ICONS.delete"
      :aria-label="t('task.subtasks.delete', { title: row.title })"
      data-testid="subtask-delete"
      @click="emit('remove')"
    />
  </li>
</template>

<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { ICONS } from '~/lib/icons'
import InlineEditable from '~/components/ui/inline/InlineEditable.vue'
import { useSubtaskSortable } from '~/composables/useSubtaskSortable'
import type { Subtask } from '~/types/task'

defineOptions({ name: 'SubtaskRow' })

const props = defineProps<{
  row: Subtask
  /** Position in the list (0-based) */
  index: number
}>()

const emit = defineEmits<{
  toggle: [done: boolean]
  rename: [title: string]
  remove: []
  /** Keyboard move by one place: -1 up, 1 down */
  step: [delta: -1 | 1]
}>()

const { t } = useI18n()

const rowEl = ref<HTMLElement | null>(null)
// UButton renders the button itself as its root element
const handleEl = ref<{ $el: HTMLElement } | null>(null)
const handleNode = computed(() => handleEl.value?.$el ?? null)

const { isDragSource } = useSubtaskSortable(computed(() => props.row.id), toRef(props, 'index'), rowEl, handleNode)
</script>
