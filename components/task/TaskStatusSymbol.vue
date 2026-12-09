<!--
@component TaskStatusSymbol
@kind component
@category input
@description The task's status as a symbol before the title of the task sheet (#1130): a quiet square trigger showing the status icon only, opening the list of the four columns with symbol and name.
@usage <TaskStatusSymbol :status="task.status" @pick="changeStatus" /> in TaskDetailContent's title row, before the title
@avoid Only the status of the open task in the sheet's title row. A status in a property row or the add form is a TaskPropertySelect; the card's status is the column it sits in.
@responsibility
- A USelect (listbox, D4 of #1130) in the `symbol` variant (app.config.ts): the trigger shows the current status's symbol only, no chevron, at the field height and as wide as it is tall; it is named "Status: <name>" (`task.detail.statusTrigger`), so the name the symbol hides is heard
- The list holds Offen, Jetzt, Wartet, Erledigt in column order, each with its symbol and name, the current one checked (aligned with TaskPropertySelect's status items); arrows, Enter and Escape come from the select
- Picking emits `pick`; the host moves the task like the status cell did (`useTaskStatusActions.changeStatus`). Picking the current status emits nothing
- Tone: Jetzt and Erledigt in the primary, Offen and Wartet muted (the board's own reading: active and done carry the colour)
-->
<template>
  <USelect
    :model-value="status"
    :items="items"
    value-key="value"
    variant="symbol"
    color="neutral"
    :trailing="false"
    :content="{ align: 'start', sideOffset: 4 }"
    :aria-label="t('task.detail.statusTrigger', { status: currentLabel })"
    data-testid="task-status-symbol"
    @update:model-value="onPick"
  >
    <template #default>
      <UIcon :name="currentIcon" class="size-6" :class="toneClass" aria-hidden="true" />
    </template>
  </USelect>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { TASK_STATUS_CONFIG, getStatusLabel } from '~/utils/taskStatusMappings'
import { TaskStatus } from '~/types/taskStatus'

defineOptions({ name: 'TaskStatusSymbol' })

const props = defineProps<{
  /** The task's current status */
  status: TaskStatus
}>()

const emit = defineEmits<{
  /** A different status was picked */
  pick: [status: TaskStatus]
}>()

const { t } = useI18n()

/** The four columns in board order (#795: "Nicht geplant" is no status) */
const ORDER: TaskStatus[] = [TaskStatus.Open, TaskStatus.Progress, TaskStatus.Waiting, TaskStatus.Done]

const items = computed(() => ORDER.map(value => ({ label: getStatusLabel(value), value, icon: TASK_STATUS_CONFIG[value].icon })))
const currentIcon = computed(() => TASK_STATUS_CONFIG[props.status]?.icon ?? TASK_STATUS_CONFIG[TaskStatus.Open].icon)
const currentLabel = computed(() => getStatusLabel(props.status))
const toneClass = computed(() => (props.status === TaskStatus.Progress || props.status === TaskStatus.Done ? 'text-primary' : 'text-muted'))

function onPick(value: unknown) {
  const next = Number(value) as TaskStatus
  if (next !== props.status) emit('pick', next)
}
</script>
