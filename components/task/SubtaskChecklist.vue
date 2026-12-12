<!--
@component SubtaskChecklist
@kind compound
@category input
@description The checklist of a task's sub tasks: the body of the "Teilaufgaben" tab in the task sheet, where steps get ticked, renamed, deleted, reordered and added.
@usage
- `<SubtaskChecklist :task-id="task.id" :can-complete="task.status !== TaskStatus.Done" @complete="changeStatus(TaskStatus.Done)" />` in the TaskDetailContent tab
- Only for a task whose source has sub tasks
@avoid
- Not a list of tasks (the board)
- Not the note (TaskDetailNotes)
- Not the next step on a board card (TaskCardNextStep)
- A sub task is never a card
@responsibility
- Reads and writes through `useSubtasks` (every change goes through `useTaskSync.editSubtasks`); holds no list of its own
- Empty (#1199, replaces the centred block of #1130): no text block, icon or button: the slot variant of EmptyState, a dashed row on the checklist's text axis ("Erster Schritt, darf winzig sein", the dashed box where a row's checkbox is) that is itself the add button (accessible name "Teilaufgabe hinzufügen"); it opens the add field in its place (the slot steps aside while it is open). Where "Unterteilen" is offered (`useSubtaskSuggestion`, #948 D2: Mac app, Apple Intelligence available), a small ghost button "Vorschlagen" sits inside the slot's row ("Schritte vorschlagen" as its accessible name): the same request as the carried-over question, loading on the button, the steps become rows and the first row's checkbox takes the focus; a failure toasts and gives the button its focus back
- Rows (SubtaskRow) in a list named "Teilaufgaben"; a ticked row stays in place
- Add row (test round 1: "a usual, common pattern, no soft button"): under a list, one quiet full-width row, a plus in the checkboxes' column and "Teilaufgabe hinzufügen" with its text starting at the same x as the row titles' text (test round 2: the label and the open field both sit past the title editor's inline padding), muted until hovered (a ghost button: no fill at rest). It opens the field in its place: Enter adds the typed title at the end and keeps the focus in the field; Escape drops the draft and closes it (the focus goes back to the row); leaving the field adds what was typed and closes it. A pasted text of several lines becomes one row per line (list marks cut off, `parseSubtaskLines`), a one-line paste is ordinary text
- Delete: at once, with a toast "Teilaufgabe gelöscht" that offers "Rückgängig" (the row comes back where it stood)
- Reorder: drag a row by its handle (own `DragDropProvider`, pointer and touch, `useSubtaskSortable`); Arrow up and Arrow down on the handle move it one place, the focus stays on the handle and the new position is announced in a polite live region
- All ticked and the task not done (`canComplete`): asks in place, at the top of the tab above the rows (test round 1 of #948), whether the task is done too (the question is scrolled into view when it opens), with one button "Als erledigt markieren" that emits `complete` (aligned with TaskCarryOverTriage: the same quiet block, one answer, no delete). Nothing completes by itself; unticking a row takes the question away
- Loading and failure have no state here: the task's own sync state (the card's cloud, the sync button) covers its sub tasks
-->
<template>
  <section class="subtask-list" data-testid="subtask-checklist">
    <!-- Ask in place, at the top of the tab: every sub task is ticked, the task itself is not done. Nothing completes by itself -->
    <UCollapsible :open="asks" @animationend="showQuestion">
      <template #content>
        <div
          ref="question"
          class="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg bg-muted/50 py-1.5 ps-4 pe-1.5"
          role="group"
          :aria-labelledby="questionId"
          data-testid="subtask-all-done"
        >
          <p :id="questionId" class="text-body text-highlighted">{{ t('task.subtasks.allDone') }}</p>
          <UButton color="neutral" variant="soft" icon="i-ph-check" data-testid="subtask-complete" @click="emit('complete')">
            {{ t('task.contextMenu.markDone') }}
          </UButton>
        </div>
      </template>
    </UCollapsible>

    <!-- Empty (#1199): the dashed slot where the first row will land; it is the add button, "Vorschlagen" sits beside it where offered -->
    <EmptyState
      v-if="showEmpty"
      ref="emptySlot"
      variant="slot"
      class="subtask-empty-slot"
      :label="t('task.subtasks.add')"
      data-testid="subtask-empty"
      @select="openAdd"
    >
      {{ t('task.subtasks.slot') }}
      <template v-if="canSuggest || suggestPending" #actions>
        <UButton
          ref="suggestButton"
          color="neutral"
          variant="ghost"
          icon="i-ph-sparkle"
          :loading="suggestPending"
          :aria-label="t('task.subtasks.suggest')"
          data-testid="subtask-suggest"
          @click="onSuggest"
        >
          {{ t('task.subtasks.suggestShort') }}
        </UButton>
      </template>
    </EmptyState>

    <DragDropProvider v-else-if="rows.length > 0" :sensors="subtaskSensors" :plugins="subtaskPlugins" @drag-end="onDragEnd">
      <ul class="subtask-list__rows" :aria-label="t('task.subtasks.listLabel')" data-testid="subtask-rows">
        <SubtaskRow
          v-for="(row, index) in rows"
          :key="row.id"
          :row="row"
          :index="index"
          @toggle="(done) => toggle(row.id, done)"
          @rename="(title) => rename(row.id, title)"
          @remove="onRemove(row.id)"
          @step="(delta) => onStep(row.id, index + delta)"
        />
      </ul>
    </DragDropProvider>

    <!-- The add row, the last row of the list: the plus sits where a row's checkbox is. At rest one quiet row that opens the field -->
    <div v-if="adding" ref="addRow" class="subtask-row subtask-row--add">
      <span class="subtask-row__plus" aria-hidden="true"><UIcon name="i-ph-plus" class="size-4 text-muted" /></span>
      <UInput
        v-model="draft"
        variant="none"
        class="min-w-0 flex-1"
        :placeholder="t('task.subtasks.addPlaceholder')"
        :aria-label="t('task.subtasks.add')"
        enterkeyhint="done"
        data-private
        data-testid="subtask-add"
        @keydown.enter.prevent="commit"
        @keydown.esc.stop="closeAdd"
        @blur="onAddBlur"
        @paste="onPaste"
      />
    </div>
    <UButton
      v-else-if="rows.length > 0"
      ref="addCta"
      class="subtask-add-cta"
      color="neutral"
      variant="ghost"
      block
      data-testid="subtask-add-open"
      @click="openAdd"
    >
      <span class="subtask-row__plus shrink-0" aria-hidden="true"><UIcon name="i-ph-plus" class="size-4" /></span>
      <span class="subtask-add-cta__label truncate">{{ t('task.subtasks.add') }}</span>
    </UButton>

    <p class="sr-only" aria-live="polite" data-testid="subtask-live">{{ announcement }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { DragDropProvider } from '@dnd-kit/vue'
import { isSortable } from '@dnd-kit/vue/sortable'
import { useToast } from '#imports'
import SubtaskRow from '~/components/task/SubtaskRow.vue'
import EmptyState from '~/components/ui/EmptyState.vue'
import { useSubtasks } from '~/composables/useSubtasks'
import { useSubtaskSuggestion } from '~/composables/useSubtaskSuggestion'
import { subtaskPlugins, subtaskSensors } from '~/composables/useSubtaskSortable'
import { isSubtaskList, parseSubtaskLines } from '~/lib/subtasks'

defineOptions({ name: 'SubtaskChecklist' })

const props = defineProps<{
  taskId: string
  /** The task is not done: the all-done question may show */
  canComplete?: boolean
}>()

const emit = defineEmits<{
  /** The user answered the all-done question: mark the task done */
  complete: []
}>()

const { t } = useI18n()
const toast = useToast()
const { rows, progress, add, toggle, rename, remove, move } = useSubtasks(() => props.taskId)

const questionId = `subtask-question-${useId()}`

/** The all-done question shows: every sub task is ticked and the task is not done */
const asks = computed(() => progress.value.allDone && props.canComplete === true)
const question = useTemplateRef<HTMLElement>('question')
/** The question opens at the top of the list, which may lie above the edge of the tab's scroll area: bring it into view */
function showQuestion() {
  if (asks.value) question.value?.scrollIntoView?.({ block: 'nearest' })
}
// Once when it opens (covers reduced motion, where no animation ends) and again when the block has its full height
watch(asks, async (open) => {
  if (!open) return
  await nextTick()
  showQuestion()
})

const draft = ref('')
/** The add field is open (the empty state and the add row step aside for it) */
const adding = ref(false)
const addRow = useTemplateRef<HTMLElement>('addRow')
const addCta = ref<{ $el?: HTMLElement } | null>(null)
const emptySlot = ref<{ focus?: () => void } | null>(null)

/** Empty and nobody adding: the empty slot */
const showEmpty = computed(() => rows.value.length === 0 && !adding.value)

async function openAdd() {
  adding.value = true
  await nextTick()
  addRow.value?.querySelector('input')?.focus()
}

function commit(event: KeyboardEvent) {
  // Enter that confirms an input method's composition is not the add
  if (event.isComposing) return
  add([draft.value])
  draft.value = ''
}

/** Escape drops the draft and closes the field (never the sheet); the focus goes back to the add row, or to the empty slot */
async function closeAdd() {
  draft.value = ''
  adding.value = false
  await nextTick()
  if (rows.value.length > 0) addCta.value?.$el?.focus()
  else emptySlot.value?.focus?.()
}

/** Leaving the field keeps what was typed (as the row titles' editor saves on blur) and closes it */
function onAddBlur() {
  if (!adding.value) return
  if (draft.value.trim()) add([draft.value])
  draft.value = ''
  adding.value = false
}

/** A pasted list becomes one row per line; a single line is pasted into the field as usual */
function onPaste(event: ClipboardEvent) {
  const text = event.clipboardData?.getData('text') ?? ''
  if (!isSubtaskList(text)) return
  event.preventDefault()
  add(parseSubtaskLines(text))
}

/** "Vorschlagen" (#948): the same request as the carried-over question's "Unterteilen", offered where that one is (D2) */
const { canSplit: canSuggest, pending: suggestPending, split } = useSubtaskSuggestion(() => props.taskId)
const suggestButton = ref<{ $el?: HTMLElement } | null>(null)
/** The button is disabled while the model works, which drops its focus: the first new row takes it, a failure gives it back */
async function onSuggest() {
  const added = await split()
  await nextTick()
  if (added) document.querySelector<HTMLElement>(`[data-testid="subtask-checklist"] [data-testid="subtask-check"]`)?.focus()
  else suggestButton.value?.$el?.focus?.()
}

/** Delete acts at once; the toast is the way back */
function onRemove(rowId: string) {
  const restore = remove(rowId)
  if (!restore) return
  const id = `subtask-deleted-${rowId}`
  toast.add({
    id,
    title: t('task.subtasks.deleted'),
    color: 'neutral',
    actions: [{
      label: t('common.undo'),
      color: 'neutral',
      variant: 'soft',
      onClick: () => {
        restore()
        toast.remove(id)
      },
    }],
  })
}

const announcement = ref('')
function announce(rowId: string, position: number) {
  const row = rows.value.find((entry) => entry.id === rowId)
  if (row) announcement.value = t('task.subtasks.moved', { title: row.title, position: position + 1, total: rows.value.length })
}

/** Keyboard move by the handle: the row moves one place and its handle keeps the focus (Vue may move the focused node) */
async function onStep(rowId: string, to: number) {
  const now = move(rowId, to)
  if (now < 0) return
  announce(rowId, now)
  await nextTick()
  document.querySelector<HTMLElement>(`[data-subtask-id="${CSS.escape(rowId)}"] [data-testid="subtask-handle"]`)?.focus()
}

/** A drop: dnd-kit has sorted the row to `index`; the list takes that order. A cancelled drag changes nothing */
function onDragEnd(event: { canceled: boolean; operation: { source: unknown } }) {
  const source = event.operation.source
  if (event.canceled || !source || !isSortable(source as never)) return
  const { id, initialIndex, index } = source as unknown as { id: string | number; initialIndex: number; index: number }
  if (initialIndex === index) return
  const now = move(String(id), index)
  if (now >= 0) announce(String(id), now)
}
</script>
