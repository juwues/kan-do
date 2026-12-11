<!--
@component NotionSubItemsQuestion
@kind component
@category feedback
@description The question in the "Teilaufgaben" tab of a Notion parent task while the sub-item choice is open: whether Notion sub-items become sub tasks, naming every card that would leave the board.
@usage
- `<NotionSubItemsQuestion :task="task" @answered="(yes) => …" />` in the "Teilaufgaben" tab of TaskDetailContent
- Shown instead of the checklist while `useNotionSubItems().asksOn(task)` holds
@avoid
- Not the checklist (SubtaskChecklist: ticks and edits rows)
- Never a modal: the question is asked in place (DESIGN.md "Ask in place")
- Not the settings field (PropertyMapper "Teilaufgaben"), which changes the answer later
@responsibility
- Question block at the top of the tab (muted background, rounded, as the carry-over and all-done questions): title, text (what changes, for every task of the database), the cards that leave (one row each: title and column, also cards of other parents; only when there is one), the Jetzt line when a Jetzt card leaves, the Notion line, then the two answers ("Als Teilaufgaben zeigen" primary first; they wrap at 390)
- The list of leaving cards follows the board live (a moved card or a new day updates it before the answer)
- Below the block the parent's sub-items, read-only, each with a status label instead of a checkbox: "Karte in {column}", "nicht geplant", "erledigt"
- A press answers once: both buttons are disabled while an answer runs, so a double press does not answer twice
- Titles are task text (`data-private`)
-->
<template>
  <section class="notion-sub-items" data-testid="notion-sub-items-question">
    <div class="mb-4 rounded-lg bg-muted/50 px-4 py-3" role="group" :aria-labelledby="titleId">
      <p :id="titleId" class="text-body font-medium text-highlighted">{{ t('notionSubItems.question.title') }}</p>
      <p class="mt-1 text-body text-toned">{{ t('notionSubItems.question.text', { n: preview.length }, preview.length) }}</p>
      <template v-if="leavingCards.length > 0">
        <p class="mt-3 text-body text-toned">{{ t('notionSubItems.question.leavingHeading', { n: leavingCards.length }, leavingCards.length) }}</p>
        <ul class="mt-1 list-disc ps-5 text-body text-toned" data-testid="notion-sub-items-leaving">
          <li v-for="card in leavingCards" :key="card.taskId" data-private>
            {{ t('notionSubItems.question.leavingRow', { title: card.title, column: columnName(card.status) }) }}
          </li>
        </ul>
      </template>
      <p v-if="leavesJetzt" class="mt-3 text-body text-toned" data-testid="notion-sub-items-jetzt">{{ t('notionSubItems.question.jetztLine') }}</p>
      <p class="mt-3 text-body text-toned">{{ t('notionSubItems.question.notionLine') }}</p>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <UButton color="primary" variant="solid" :disabled="pending" data-testid="notion-sub-items-yes" @click="onAnswer(true)">
          {{ t('notionSubItems.question.yes') }}
        </UButton>
        <UButton color="neutral" variant="soft" :disabled="pending" data-testid="notion-sub-items-no" @click="onAnswer(false)">
          {{ t('notionSubItems.question.no') }}
        </UButton>
      </div>
    </div>

    <ul class="flex flex-col" :aria-label="t('notionSubItems.preview.label')" data-testid="notion-sub-items-preview">
      <li v-for="row in preview" :key="row.id" class="flex min-h-10 items-center justify-between gap-3 border-b border-default py-2 last:border-b-0">
        <span class="min-w-0 flex-1 truncate text-body text-default" data-private>{{ row.title }}</span>
        <span class="shrink-0 text-sm text-muted">{{ placeLabel(row.place) }}</span>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { useNotionSubItems, type SubItemPlace } from '~/composables/useNotionSubItems'
import type { Task } from '~/types/task'

defineOptions({ name: 'NotionSubItemsQuestion' })

const props = defineProps<{ task: Task }>()
const emit = defineEmits<{ answered: [yes: boolean] }>()

const { t } = useI18n()
const titleId = useId()
const subItems = useNotionSubItems()
const { leavingCards, leavesJetzt, columnName } = subItems
const preview = computed(() => subItems.previewOf(props.task))

function placeLabel(place: SubItemPlace): string {
  switch (place.kind) {
    case 'card': return t('notionSubItems.preview.card', { column: columnName(place.status) })
    case 'done': return t('notionSubItems.preview.done')
    default: return t('notionSubItems.preview.notPlanned')
  }
}

const pending = ref(false)
async function onAnswer(yes: boolean) {
  if (pending.value) return
  pending.value = true
  try {
    // The answer converts at once (a Jetzt card's push may still run): the sheet moves the focus right away
    const done = subItems.answer(yes)
    emit('answered', yes)
    await done
  } finally {
    pending.value = false
  }
}
</script>
