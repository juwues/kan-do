<!--
@component TaskCardNextStep
@kind component
@category action
@description The sub-task line of a board card: the next open sub task with a round button that ticks it off right there, the count of done sub tasks, or a double check once all are ticked.
@usage
- `<TaskCardNextStep :next="{ id, title } | null" :done="2" :total="5" @tick="(id) => …" />` in TaskCard, under the title
- For a card outside Erledigt whose task has sub tasks
@avoid
- Not the checklist (SubtaskChecklist in the task sheet)
- Never a card of its own: a sub task is never a card
- Not a progress display (TaskProgressChip is the timebox)
@responsibility
- One line: round tick button, the sub task's title (one line, cut with an ellipsis), the count "2/5" in muted numerals at the end
- The tick button is the round 28 px button with a 44 px hit area (`data-round="sm"`, the look and target the card menu button of #296 had); it is named "„{title}“ abhaken"
- A tick is acknowledged before the next step replaces it (test round 1 of #948, user, 2026-12-03): the ticked step stays for `ACK_HOLD_MS` (400 ms, halved in test round 3) with a filled green check that springs in (scale 0.6 to 1 with an overshoot, 300 ms, no spring under reduced motion) and its title struck through (the count already counts it), then the next open step slides in from the right while the ticked one slides out to the left (`--duration-slow`, `--ease-standard`; the line clips the slide). The write happens at the press, the hold is display only. A press during the hold does nothing. Reduced motion: no slide, the swap is plain after the hold. A focused tick button hands the focus to the next step's button, or to the card when none is left
- All ticked: the line stays (test round 1: the card keeps showing that it has sub tasks), only a muted double check and the count "3/3", left aligned, no text label (test round 2 of #948, user, 2026-12-03); the check carries "Alle Teilaufgaben erledigt" as hidden text for assistive tech; nothing to press, the sheet's tab holds the list
- A press on the button is never a drag, never opens the sheet and never reaches the card's keys: pointer, click and key events stop at it (as the plan arrows do)
- `static` (the drag preview, a trash entry, a draft): the same line with a plain ring instead of the button, nothing to press
- The count is read as "2 von 5 Teilaufgaben erledigt"; the numerals themselves are hidden from assistive tech
- A tick is announced in a polite live region ("„{title}“ abgehakt", #990 hardening, the design review's P2 of #1017): the swap itself moves no focus a screen reader would follow
-->
<template>
  <div class="task-next-step -ms-1 mt-0.5 flex items-center gap-1.5 text-sm text-toned" data-testid="task-next-step">
    <div class="task-next-step__track relative min-w-0" :class="shown ? 'flex-1' : 'shrink-0'">
      <Transition name="task-next-step-slide" @enter="onEnter">
        <div :key="lineKey" class="flex min-w-0 items-center gap-1.5" :data-acknowledged="acknowledged ? '' : undefined">
          <template v-if="shown">
            <span v-if="static" class="flex size-7 shrink-0 items-center justify-center text-muted" aria-hidden="true">
              <UIcon name="i-lucide-circle" class="size-5" />
            </span>
            <UButton
              v-else
              class="shrink-0"
              data-round="sm"
              color="neutral"
              variant="ghost"
              square
              :aria-label="t('task.subtasks.tick', { title: shown.title })"
              data-testid="task-next-step-tick"
              @pointerdown.stop
              @click.stop.prevent="onTick"
              @keydown.stop
            >
              <UIcon
                :name="acknowledged ? 'i-lucide-circle-check' : 'i-lucide-circle'"
                class="size-5"
                :class="acknowledged ? 'task-next-step__check--acknowledged text-primary' : undefined"
                aria-hidden="true"
              />
            </UButton>
            <span
              class="min-w-0 flex-1 truncate"
              :class="acknowledged ? 'text-muted line-through' : undefined"
              data-private
              data-testid="task-next-step-title"
            >{{ shown.title }}</span>
          </template>
          <template v-else>
            <!-- All ticked (test round 2, user): just the double check, left aligned; the count follows it, the meaning is read out -->
            <span class="flex size-7 shrink-0 items-center justify-center text-muted" data-testid="task-next-step-all-done">
              <UIcon name="i-lucide-check-check" class="size-5" aria-hidden="true" />
              <span class="sr-only">{{ t('task.subtasks.allDoneCard') }}</span>
            </span>
          </template>
        </div>
      </Transition>
    </div>
    <span class="sr-only" role="status" aria-live="polite" data-testid="task-next-step-live">{{ announcement }}</span>
    <span class="shrink-0 text-muted tabular-nums" data-testid="task-next-step-count">
      <span aria-hidden="true">{{ t('task.subtasks.count', { done, total }) }}</span>
      <span class="sr-only">{{ t('task.subtasks.countAria', { done, total }) }}</span>
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'

defineOptions({ name: 'TaskCardNextStep' })

/** How long a ticked step stays, checked and struck through, before the next one replaces it ("for a moment", #948) */
const ACK_HOLD_MS = 400

interface Step {
  id: string
  title: string
}

const props = defineProps<{
  /** The first open sub task; `null` when every one is ticked */
  next: Step | null
  /** How many sub tasks are ticked */
  done: number
  /** How many sub tasks the task has */
  total: number
  /** Nothing to press: the drag preview, a trash entry, a draft */
  static?: boolean
}>()

const emit = defineEmits<{
  /** The user ticked the sub task `id` off */
  tick: [id: string]
}>()

const { t } = useI18n()

/** The step just ticked, shown checked until the hold ends */
const acknowledged = ref<Step | null>(null)
const shown = computed(() => acknowledged.value ?? props.next)
/** What the live region last said: the step just ticked */
const announcement = ref('')
const lineKey = computed(() => shown.value?.id ?? 'all-done')

let holdTimer: ReturnType<typeof setTimeout> | undefined
/** The ticked step's button had the focus when the hold ended: the line that replaces it takes it */
let handFocus = false

function onTick() {
  const step = props.next
  if (acknowledged.value || !step) return
  acknowledged.value = { ...step }
  announcement.value = t('task.subtasks.ticked', { title: step.title })
  emit('tick', step.id)
  holdTimer = setTimeout(endHold, ACK_HOLD_MS)
}

function endHold(): void {
  holdTimer = undefined
  const active = document.activeElement
  handFocus = !!active && active.closest('[data-acknowledged]') !== null && active.closest('.task-next-step') !== null
  acknowledged.value = null
}

/** The entering line: the next step's button, or (all ticked) the card, takes the focus the ticked step's button had */
function onEnter(el: Element) {
  if (!handFocus) return
  handFocus = false
  // The card itself is reached through its focusable list wrapper (dnd-kit's sortable), the nearest ancestor with a tabindex
  const target = el.querySelector<HTMLElement>('[data-testid="task-next-step-tick"]') ?? el.parentElement?.closest<HTMLElement>('[tabindex]')
  target?.focus({ preventScroll: true })
}

onBeforeUnmount(() => {
  if (holdTimer) clearTimeout(holdTimer)
})
</script>

