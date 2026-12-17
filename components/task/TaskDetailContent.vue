<!--
@component TaskDetailContent
@kind compound
@category input
@description The shared presentational body of the task detail, with inline editing; the board and the statistics open the same sheet.
@usage
- `<TaskDetailContent :task-id="taskId" :start-smaller="smaller" />`
- Used by `TaskSheetDetail`, the body of the detail route in the task sheet (`/tasks/:id` and `/statistics/:id`)
@avoid
- Not the add form (TaskForm)
@responsibility
- Two panes (#1130, choice 1A; reverses the Details / Eigenschaften tabs of #870): the title row across (the status symbol, the title, the task menu; the close button of the shell beside it), the carried-over question under the title, then the properties on the left, always visible, and on the right a pane with the tabs Teilaufgaben and Notiz only (`UTabs` link, "Switch a view in a page"), the footer line (TaskDetailMetadata: source, creation date, the planned-days line with its dots from day 2 and, for ad-hoc work, its badge, #886) under both. Desktop sheet (`TaskMorphShell`, fixed frame #870): one grid (`.task-sheet-panes--desk`, task-detail.css), two equal columns; the property column and the tab body each scroll on their own and show the soft edge shadow where they continue (`.task-scroll-cue`, #871). Drawer: one column, scrolled by the drawer: title, properties, the tabs (the list sticks to the top), the footer; the tab body keeps a minimum height (`min-h-64`) so a short tab does not lower the drawer. Focus rings of the tab body (the note's textarea, the sub task field) are never clipped by its scroll box (#1130, test round 3: user, "notes focus outline is cut off"): `overflow-y: auto` clips on x as well, so on the desktop the body is 24 px wider than the pane (`w-[calc(100%+2rem)]`, `-ms-7`, 28 px padding at the start, 4 px at the end: the sub task handle stands in that start gutter, #1251) and the content stays where it was; the property column scrolls in with `scroll-padding-block` so a field focused below the fold keeps its ring No tab at all (a preview without a note, a Reminders task without one): no pane
- The pane opens on Teilaufgaben when the task has sub tasks, else on Notiz when it has a note, else on Teilaufgaben (D1); the tab is local state, chosen again with each task; a tab that goes away while open hands over to the other. Teilaufgaben (#940) only for a source with sub tasks (Local, Todoist, Notion once its sub-items are on; #949: also a Notion parent while the connection's sub-item choice is open, with NotionSubItemsQuestion and a dot on the tab), its tab shows done/total as an outline badge (read as "2 von 5 Teilaufgaben erledigt"); Notiz holds the note alone (TaskDetailNotes), its tab marks a note with a dot ("vorhanden" for assistive tech); a source that owns the text shows it only when there is a note. The inactive tab is not mounted: an open editor ends by its blur when the tab is left
- Properties, in this order (#1130): Priorität, Thema, Aktivität, Zeiterfassung (TaskTimeTracking: time spent and timebox as one sentence with its own row, the timebox offer under it), "Erledigt am" on a done task, then the board's extra properties (TaskDetailCustomFields, one column). Label left of the value (TaskPropertyRow); no per-row icons, dividers or chips (kd#176); Zeiterfassung's 4 px line is the one bar on the sheet, still no ring
- Status (#1130): TaskStatusSymbol before the title, the symbol only, a list of Offen, Jetzt, Wartet, Erledigt with symbol and name; picking moves the task through `useTaskStatusActions.changeStatus` (#795: four statuses)
- Planning for today (#1130, replaces the Heute switch of #795): the task menu's action "Für heute einplanen" / "Nicht für heute planen" (`useTaskStatusActions.togglePlanned`); on a Jetzt task disabled with "Jetzt gehört immer zu heute.", no entry on a done task or in a preview. Ad-hoc work (#796) is the menu's checked entry and the footer's badge
- Task menu (#705, TaskSheetMenu): open in source, move to source, today, "Kam spontan dazu", "ID kopieren" and Delete behind one ⋯ button. Desktop: absolutely left of the shell's close button; drawer: in the title row. It follows the title in the DOM, so the tab order is close, status, title, menu. The id is shown nowhere: `copyId` copies it and confirms with a toast, a failure reports through `useErrorHandler` (`copy_id`)
- Control alignment (#1130, kd#201): the status symbol, the menu and the close button are 36 px squares (44 px on a phone) on the title's first line (`--sheet-control-top`), the X in the middle of its button; the title block ends 96 px (`pe-24` worth) from the sheet's edge, so it never runs under the controls. The triage block sits below them, across both panes
- Render the error state when the task is not found; handle inline updates and synchronization (every field edit goes through `useTaskSync().editTask`; time spent through the store's `setTimeSpent`, which also resolves an open "Zeit abziehen" question, #356)
- Topic and activity pickers (TopicPropertyPicker): the topic mark before each option, no control inside an option; an edit mode in the picker's footer ("Bearbeiten" / "Fertig") lists one button row per option, and a row closes the picker and opens the shared TopicEditorHost under the property rows (#430, #431, #443); topics also get a "Themen verwalten" row. A source that owns the text (Reminders, #551) shows Thema and Aktivität as plain values and leaves an empty one out
- Host the carried-over triage block (#99) under the title (#846) and the planned-days line "An {n} Tagen eingeplant" with its dots in the footer (#1130, user, test round 2: it left the title block); a status change that ends the nudge closes the block and the footer line appears. "Unterteilen" (#948) opens Teilaufgaben and focuses its tab
- Done day (kd#131, agent-decided): a done task has the row "Erledigt am" after Zeiterfassung, the correction of a task marked done late, not part of completing: a DatePickerField without Löschen, limited to the days from the task's creation to today; picking a day goes through `useTaskSync.setCompletedDay`. A task whose connection holds no completion date says "Gilt nur in Kan-do." beside the value
- The title's error line is not held open (#846; #594 held it): the lines under the title follow the title directly, and the rare error (an emptied title) opens its line while the field is being edited
-->

<template>
  <div v-if="isError" class="px-6 py-8" :class="{ 'pe-16': twoColumn }" data-testid="task-not-found">
    <SectionHeader tag="h2">{{ t('task.notFoundTitle') }}</SectionHeader>
    <p class="mt-1 text-body text-muted">{{ t('task.notFoundMessage') }}</p>
  </div>

  <!-- Two panes (#1130, 1A): the title row across, the properties left, Teilaufgaben / Notiz right, the footer under. Desktop sheet: one grid in the fixed frame, each pane scrolls on its own. Drawer: one column, scrolled by the drawer -->
  <div
    v-else-if="task"
    class="task-detail-content task-sheet-panes"
    :class="twoColumn ? 'task-sheet-panes--desk min-h-0 flex-1' : 'task-sheet-panes--drawer'"
    :data-testid="twoColumn ? 'task-detail-sheet' : 'task-detail-scroll'"
  >
    <!-- Title row: the status symbol, the title, the task menu; always first, so they are at the same place in every state (#846). On desktop the menu sits left of the shell's close button, both on the title's first line -->
    <div class="task-sheet-panes__head" data-testid="task-detail-header">
      <TaskStatusSymbol :status="task.status" class="-ms-2 shrink-0" @pick="(status) => changeStatus(status)" />
      <div class="min-w-0 flex-1">
        <InlineEditable
          ref="titleEditable"
          data-private
          :model-value="task.title"
          :label="t('task.field.title')"
          required
          :readonly="!canEditText"
          :required-message="t('task.form.titleRequired')"
          class="text-headline"
          display-class="font-display max-md:min-h-11"
          size="xl"
          :aria-describedby="isSmallerStep ? smallerHintId : undefined"
          @save="(val) => handleTitleSave(val as string)"
          @cancel="isSmallerStep = false"
        />
        <p v-if="isSmallerStep" :id="smallerHintId" class="mt-1 text-body text-muted" data-testid="carry-over-smaller-hint">
          {{ t('task.carryOver.smallerHint') }}
        </p>
        <p v-else-if="remindersHint" class="mt-1 flex items-center gap-2 text-sm text-muted" data-testid="reminders-hint-line">
          <UIcon :name="remindersHint.icon" class="size-4 shrink-0" aria-hidden="true" />
          {{ remindersHint.text }}
        </p>
      </div>
      <!-- Task menu (#705): beside the title on the drawer; on desktop absolutely left of the shell's close button, still after the title in the tab order. Planning for today lives here (#1130) -->
      <TaskSheetMenu
        v-bind="actionProps"
        :adhoc="task.isUnplanned === true"
        :planned="task.status === TaskStatus.Done || isPreview ? undefined : isPlannedToday"
        :planned-fixed="!canTogglePlanned"
        class="task-sheet-panes__menu"
        @open="openSource"
        @move="moveToSource"
        @delete="emit('delete')"
        @update:adhoc="(on: boolean) => updateAndSync({ isUnplanned: on })"
        @update:planned="(on: boolean) => togglePlanned(on)"
        @copy-id="copyId"
      />
    </div>

    <!-- Carried-over triage (#99): only for Offen/Jetzt cards past the threshold. Under the title (#846), across both panes -->
    <UCollapsible v-if="!isPreview" :open="triageOpen" class="task-sheet-panes__triage">
      <template #content>
        <TaskCarryOverTriage
          :task-id="task.id"
          :hold="!triageOpen"
          class="mb-3"
          @kept="onTriageKept"
          @delete="emit('delete')"
          @split="onTriageSplit"
        />
      </template>
    </UCollapsible>

    <!-- Left: the properties, always visible (#1130): Priorität, Thema, Aktivität, Zeiterfassung, then the board's extra properties. The DOM order is the tab order -->
    <div class="task-sheet-panes__props" :class="{ 'task-scroll-cue': twoColumn }" data-testid="task-property-list">
      <TaskPropertyRow :label="t('task.field.priority')">
        <TaskPropertySelect
          :label="t('task.field.priority')"
          :model-value="priorityValue"
          :items="priorityItems"
          value-key="value"
          :hint="t('task.form.priorityHint')"
          data-testid="task-priority-select"
          @update:model-value="(val) => updatePriority(Number(val))"
        />
      </TaskPropertyRow>

      <!-- A source that owns the text (Reminders, #551) also owns the Thema and the Aktivität: the list. Shown as plain values, never as pickers; an empty one is left out -->
      <TaskPropertyRow v-if="!canEditText && task.topic" :label="t('task.field.topic')" private>
        <InlineEditable readonly affordance="rule" :model-value="task.topic" :label="t('task.field.topic')" data-private data-testid="task-topic-readonly" />
      </TaskPropertyRow>
      <TaskPropertyRow v-else-if="canEditText" :label="t('task.field.topic')" private>
        <TopicPropertyPicker
          kind="topic"
          :editable="!isPreview"
          :label="t('task.field.topic')"
          :task="task"
          :model-value="task.topic"
          :items="propertyOptionsStore.getTopicOptions"
          :placeholder="t('task.form.choose')"
          :search-placeholder="t('task.field.topicSearch')"
          :clear-label="t('task.property.clear', { field: t('task.field.topic') })"
          create-item
          @update:model-value="(val) => updateTopic(val)"
          @clear="updateTopic(null)"
          @create="handleCreateTopic"
          @edit="(name) => openEditor('topic', name)"
        />
      </TaskPropertyRow>

      <TaskPropertyRow v-if="!canEditText && task.activity" :label="t('task.field.activity')" private>
        <InlineEditable readonly affordance="rule" :model-value="task.activity" :label="t('task.field.activity')" data-private data-testid="task-activity-readonly" />
      </TaskPropertyRow>
      <TaskPropertyRow v-else-if="canEditText" :label="t('task.field.activity')" private>
        <TopicPropertyPicker
          kind="activity"
          :editable="!isPreview"
          :label="t('task.field.activity')"
          :model-value="task.activity"
          :items="propertyOptionsStore.getActivityOptions"
          :placeholder="t('task.form.choose')"
          :search-placeholder="t('task.field.activitySearch')"
          :clear-label="t('task.property.clear', { field: t('task.field.activity') })"
          create-item
          @update:model-value="(val) => updateActivity(val)"
          @clear="updateActivity(null)"
          @create="handleCreateActivity"
          @edit="(name) => openEditor('activity', name)"
        />
      </TaskPropertyRow>

      <!-- The shared topic editor (#430): under the rows of Thema and Aktivität -->
      <div v-if="editing">
        <TopicEditorHost :key="`${editing.kind}:${editing.name}`" nested :topic="editing.name" :kind="editing.kind" @close="closeEditor" />
      </div>

      <!-- Zeiterfassung (#1130, 2C): time spent and timebox as one sentence, both editable in place; without a timebox it offers one -->
      <TaskTimeTracking
        :spent-seconds="liveTimeSpent(task)"
        :box-seconds="task.timeBoxSeconds"
        :suggestion="timeboxSuggestion?.suggestedMinutes ?? null"
        @set-spent="(minutes) => setTimeSpentAndSync(minutes * 60)"
        @set-box="(minutes) => updateAndSync({ timeBoxSeconds: minutes ? minutes * 60 : null })"
      />

      <!-- Done day (kd#131): only on a done task; corrects the day of a task marked done late -->
      <TaskPropertyRow v-if="doneDay" :label="t('task.field.doneDay')" data-done-day-row>
        <DatePickerField
          :model-value="{ start: doneDay }"
          :label="t('task.field.doneDay')"
          :min-day="doneDayLimits.min"
          :max-day="doneDayLimits.max"
          :clearable="false"
          :disabled="isPreview"
          @update:model-value="(val) => updateDoneDay(val?.start)"
        />
        <span v-if="doneDayLocalOnly" class="text-sm text-muted" data-testid="done-day-local-only">{{ t('task.doneDay.localOnly') }}</span>
      </TaskPropertyRow>

      <!-- The board's extra properties: no tab of their own any more (#1130), they follow the standard ones -->
      <TaskDetailCustomFields
        v-if="hasCustom"
        :key="task.id"
        :custom-list="customList"
        data-testid="task-custom-properties"
        @update="updateCustomField"
      />
    </div>

    <!-- Right: Teilaufgaben and Notiz only (#1130, "Switch a view in a page"); opens on the tab with content (D1). In the drawer the tab list sticks to the top -->
    <section v-if="tabs.length > 0" class="task-sheet-panes__pane">
      <UTabs
        ref="tabsRoot"
        v-model="tab"
        :items="tabs"
        variant="link"
        class="task-sheet-panes__tabs gap-0"
        :ui="{
          list: twoColumn ? 'w-auto shrink-0 self-stretch px-0' : 'sticky top-0 z-10 w-auto shrink-0 self-stretch px-0 before:absolute before:inset-y-0 before:-inset-x-6 before:-z-10 before:bg-elevated',
          content: twoColumn ? 'task-scroll-cue -ms-7 min-h-0 w-[calc(100%+2rem)] flex-1 self-start overflow-y-auto overscroll-contain ps-7 pe-1 pt-4 pb-2' : 'min-h-64 pt-4 pb-6',
        }"
        data-testid="task-detail-tabs"
      >
        <template #trailing="{ item }">
          <!-- A note is not counted: a mark says there is one (#870) -->
          <span v-if="item.value === 'notes' && task.notes" class="flex items-center" data-testid="task-notes-mark">
            <span class="size-1.5 rounded-full bg-primary" aria-hidden="true" />
            <span class="sr-only">{{ t('task.detail.tabNotesFilled') }}</span>
          </span>
          <!-- Notion sub-items (#949): a question waits in the tab -->
          <span v-else-if="item.value === 'subtasks' && asksSubItems" class="flex items-center" data-testid="notion-sub-items-dot">
            <span class="size-1.5 rounded-full bg-primary" aria-hidden="true" />
            <span class="sr-only">{{ t('notionSubItems.tabDot') }}</span>
          </span>
          <!-- Sub tasks (#940): done/total once there is one; the numerals are read as a sentence -->
          <UBadge v-else-if="item.value === 'subtasks' && subtaskProgressNow.total > 0" color="neutral" variant="outline" data-testid="subtask-tab-count">
            <span aria-hidden="true">{{ t('task.subtasks.count', { done: subtaskProgressNow.done, total: subtaskProgressNow.total }) }}</span>
            <span class="sr-only">{{ t('task.subtasks.countAria', { done: subtaskProgressNow.done, total: subtaskProgressNow.total }) }}</span>
          </UBadge>
        </template>

        <!-- Sub tasks (#940): only for a source that has sub tasks -->
        <template #subtasks>
          <!-- Notion sub-items (#949): while the connection's choice is open, the tab asks in place instead -->
          <NotionSubItemsQuestion v-if="asksSubItems" :task="task" @answered="onSubItemsAnswered" />
          <SubtaskChecklist v-else :task-id="task.id" :can-complete="task.status !== TaskStatus.Done" @complete="changeStatus(TaskStatus.Done)" />
        </template>

        <!-- The note: the tab names it, so it has no label of its own -->
        <template #notes>
          <div data-testid="task-notes-column">
            <TaskDetailNotes :notes="task.notes" :readonly="!canEditText" @save="updateNotes" />
          </div>
        </template>
      </UTabs>
    </section>

    <!-- Footer line (#846): the source and the creation date, always there -->
    <TaskDetailMetadata
      class="task-sheet-panes__foot"
      :source="taskSource"
      :icon="sourceMetaOf(task.source).icon"
      :created-at="formatDate(task.createdAt)"
      :adhoc="task.isUnplanned === true"
      :carry-over-day="isCarryOverVisible && !isCarryOverNudgeDue ? carryOverDay : undefined"
    />
  </div>
</template>

<script setup lang="ts">
import { openExternal } from '~/utils/openExternal';
import { toRef, computed, ref, watch, nextTick, useId, onMounted } from 'vue';
import { useOverlayIsDesktop } from '~/composables/useIsDesktop';
import { useTaskDetail, applyCustomValue } from '~/composables/useTaskDetail';
import { useLocaleFormat } from '~/composables/useLocaleFormat';
import { useI18n } from 'vue-i18n';
import { getPriorityLabel } from '~/utils/taskStatusMappings';
import { useTaskStatusActions } from '~/composables/useTaskStatusActions';
import { TaskStatus } from '~/types/taskStatus';
import SectionHeader from '~/components/ui/SectionHeader.vue';
import InlineEditable from '~/components/ui/inline/InlineEditable.vue';
import { useTasksStore } from '~/store/tasks';
import { useDayRecapStore } from '~/store/dayRecap';
import { usePropertyOptionsStore } from '~/store/propertyOptions';
import { useTimeboxSuggestion } from '~/composables/useTimeboxSuggestion';
import { useTaskSync } from '~/composables/useTaskSync';
import { useTaskMoveTargets } from '~/composables/useTaskMoveTargets';
import { usePropertyOptionsSync } from '~/composables/usePropertyOptionsSync';
import TaskDetailCustomFields from '~/components/task/TaskDetailCustomFields.vue';
import TaskPropertyRow from '~/components/task/TaskPropertyRow.vue';
import TaskDetailNotes from '~/components/task/TaskDetailNotes.vue';
import TaskDetailMetadata from '~/components/task/TaskDetailMetadata.vue';
import TaskSheetMenu from '~/components/task/TaskSheetMenu.vue';
import SubtaskChecklist from '~/components/task/SubtaskChecklist.vue';
import NotionSubItemsQuestion from '~/components/task/NotionSubItemsQuestion.vue';
import { useNotionSubItems } from '~/composables/useNotionSubItems';
import { subtaskProgress } from '~/lib/subtasks';
import TaskPropertySelect from '~/components/task/TaskPropertySelect.vue';
import TaskStatusSymbol from '~/components/task/TaskStatusSymbol.vue';
import TaskTimeTracking from '~/components/task/TaskTimeTracking.vue';
import DatePickerField from '~/components/task/DatePickerField.vue';
import { doneDayBounds } from '~/lib/doneDay';
import { dayKey } from '~/utils/recapDay';
import { useRemindersHint } from '~/composables/useRemindersHint';
import { useToday } from '~/composables/useToday';
import TopicPropertyPicker from '~/components/task/TopicPropertyPicker.vue';
import TopicEditorHost from '~/components/topic/TopicEditorHost.vue';
import TaskCarryOverTriage from '~/components/task/TaskCarryOverTriage.vue';
import { useTaskCarryOver } from '~/composables/useCarryOver';
import { deleteLabelKey, sourceCan, sourceTaskUrl } from '~/lib/taskSources';
import { sourceMetaOf } from '~/utils/sourceMeta';
import { useErrorHandler } from '~/composables/useErrorHandler';
import { useToast } from '#imports';
import { normalizePriority } from '~/lib/priority';
import { liveTimeSpent } from '~/lib/liveTime';
import type { Task, TaskCustomValue } from '~/types/task';
import type { NameKind } from '~/lib/topicNames';

defineOptions({ name: 'TaskDetailContent' });

const { t } = useI18n();

const emit = defineEmits<{
  (e: 'delete' | 'close'): void
}>();

/**
 * @property taskId - The ID of the task to display details for. If null, displays error state.
 */
const props = withDefaults(defineProps<{
  /**
   * The ID of the task to display details for.
   * If null, the component will display an error or empty state.
   */
  taskId: string | null;
  /**
   * If true, disables synchronization with external integrations.
   * Useful for previews.
   */
  isPreview?: boolean;
  /**
   * Opened through "Make smaller" in the closing step (#98): start the title edit with the
   * first-small-step hint once the sheet is open, as if the triage block's button was pressed.
   */
  startSmaller?: boolean;
}>(), {
  isPreview: false,
  startSmaller: false,
});

const tasksStore = useTasksStore();
const propertyOptionsStore = usePropertyOptionsStore();
const { calculateSuggestion } = useTimeboxSuggestion();
const { editTask, syncTaskToIntegration, setCompletedDay } = useTaskSync();
const { ensureOptionsAvailable } = usePropertyOptionsSync();

// Ensure property options are available when this component is used
// Skip in preview mode to avoid side effects
if (!props.isPreview) {
  ensureOptionsAvailable();
}

// Use the shared composable
const taskIdRef = toRef(props, 'taskId');
const {
  task,
  isError,
  taskSource,
  doneDayLocalOnly,
  hasCustom,
  customList,
} = useTaskDetail(taskIdRef);

const { changeStatus, isPlannedToday, canTogglePlanned, togglePlanned } = useTaskStatusActions(task);
const { targets: moveTargets, move: moveToSource } = useTaskMoveTargets(() => (props.isPreview ? null : task.value));

// Desktop sheet (>=768px, #468): the fixed frame, two columns of cells, the open tab the one scroll area. Below that the sheet is a drawer: one column, one scrolling page.
// Follows the sheet's frozen variant, not the live query, so a resize while open cannot disagree with the layout the sheet actually shows (#199).
const twoColumn = useOverlayIsDesktop();

const priorityItems = computed(() => [
  { label: getPriorityLabel(1), value: 1, icon: 'i-lucide-flag' },
  { label: getPriorityLabel(2), value: 2, icon: 'i-lucide-flag' },
  { label: getPriorityLabel(3), value: 3, icon: 'i-lucide-signal-high' },
]);

// Priority display computed properties
const priorityValue = computed(() => normalizePriority(task.value?.priority));

/**
 * A field edit goes through the one edit path, `useTaskSync().editTask` (#770): a new operation version, the store,
 * then the push to the task's own source. The preview (the `/ui` catalog) writes the store only and pushes nothing.
 */
function updateAndSync(updates: Partial<Task>) {
  if (!task.value) return;
  if (props.isPreview) {
    tasksStore.updateTask(task.value.id, updates);
    return;
  }
  void editTask(task.value.id, updates);
}

/** Sets the task's total time spent (kd#4); like `updateAndSync`, with the store action that queues the total for the source */
function setTimeSpentAndSync(seconds: number) {
  if (!task.value) return;
  const operationVersion = tasksStore.incrementTaskOperationVersion(task.value.id);
  if (!tasksStore.setTimeSpent(task.value.id, seconds)) return;
  // The typed total is the truth: an open "Zeit abziehen" question for this task (#356) would lower it again
  useDayRecapStore().resolveTimeOffer(task.value.id);
  if (!props.isPreview) {
    const updatedTask = tasksStore.task(task.value.id);
    if (updatedTask) syncTaskToIntegration(updatedTask, operationVersion);
  }
}

// Done day (kd#131): the local calendar day of a done task's completion, and the days it may be moved to
const { today } = useToday();
// Reminders plans by date (#553): the line under the title says why the task is where it is
const remindersHint = useRemindersHint(() => task.value ?? undefined);
const doneDay = computed(() => {
  const current = task.value;
  if (!current || current.status !== TaskStatus.Done || !current.completedAt) return null;
  const at = new Date(current.completedAt);
  return Number.isNaN(at.getTime()) ? null : dayKey(at);
});
const doneDayLimits = computed(() => doneDayBounds(task.value ?? {}, today.value));

function updateDoneDay(day: string | undefined) {
  if (!task.value || props.isPreview || !day || day === doneDay.value) return;
  setCompletedDay(task.value.id, day);
}

// Carried-over cue (#99): the line under the title (day 2+) and the triage block's title actions
const {
  displayDay: carryOverDay,
  isVisible: isCarryOverVisible,
  isNudgeDue: isCarryOverNudgeDue,
  keep: keepCarryOver,
} = useTaskCarryOver(task);
const titleEditable = ref<InstanceType<typeof InlineEditable> | null>(null);
const isSmallerStep = ref(false);
/** The triage block stays open after "Ja, behalten" (it shows the confirmation), like the component's own `kept`; a status change that ends the nudge closes it over `--duration-slow` (#610) */
const triageKept = ref(false);
const triageOpen = computed(() => isCarryOverNudgeDue.value || triageKept.value);
watch(() => task.value?.id, () => { triageKept.value = false; });
function onTriageKept() {
  triageKept.value = true;
  focusTitle();
}
/**
 * "Unterteilen" (#948) added the suggested steps: show them in their tab. The question folds away with the button that
 * had the focus, so the focus goes to the Teilaufgaben tab (the user hears where the steps are).
 */
function onTriageSplit() {
  tab.value = 'subtasks';
  void nextTick(() => tabsRoot.value?.$el?.querySelector<HTMLElement>('[data-slot="list"] [data-state="active"]')?.focus());
}
/**
 * The sub-item question was answered (#949): yes shows the checklist in the same tab, no takes the tab away (Notiz
 * opens). The pressed button is gone either way, so the focus goes to the open tab.
 */
function onSubItemsAnswered(yes: boolean) {
  if (!yes) tab.value = 'notes';
  void nextTick(() => tabsRoot.value?.$el?.querySelector<HTMLElement>('[data-slot="list"] [data-state="active"]')?.focus());
}
const smallerHintId = useId();

// Leaving the title editor without a change (blur, Escape) ends the smaller-step hint as well.
watch(() => titleEditable.value?.isEditing, (editing) => {
  if (editing === false) isSmallerStep.value = false;
});

onMounted(() => {
  if (!props.startSmaller || props.isPreview) return;
  // Wait for the sheet's own focus handling (reka FocusScope) so the edit field keeps focus
  window.setTimeout(() => { if (isCarryOverNudgeDue.value) startSmallerStep(); }, 250);
});

/** After Keep the block disappears: keep focus in the sheet, on the title. */
function focusTitle() {
  nextTick(() => {
    document.querySelector<HTMLElement>('[data-testid="task-detail-header"] [data-inline-editable] [role="button"]')?.focus();
  });
}

/** Make smaller: edit the title in place with the "first small step" hint. */
function startSmallerStep() {
  isSmallerStep.value = true;
  titleEditable.value?.startEdit();
}

/** A title saved as the smaller step is a fresh choice: it also silences the nudge, like Keep. */
function handleTitleSave(newTitle: string) {
  updateTitle(newTitle);
  if (isSmallerStep.value) {
    isSmallerStep.value = false;
    keepCarryOver();
  }
}

/** Title, notes, Thema and Aktivität belong to the task's source for Reminders (#551; the list is the Thema or the Aktivität): shown, never edited here */
const canEditText = computed(() => sourceCan(task.value?.source ?? 'local', 'editText'));

// The pane's tabs (#1130): Teilaufgaben and Notiz only. A tab exists only when it has something to show or to add:
// Notiz unless the source owns the text and the task has no note (Reminders, #551); Teilaufgaben (#940) for a task whose
// source has sub tasks (`sourceCan`), never in a preview. No tab at all: no pane.
type DetailTab = 'subtasks' | 'notes';
const hasNotesTab = computed(() => canEditText.value || !!task.value?.notes);
// Notion sub-items (#949): while the connection's choice is open, a parent with sub-items has the tab too, with the question
const notionSubItems = useNotionSubItems();
const asksSubItems = computed(() => !props.isPreview && notionSubItems.asksOn(task.value));
const hasSubtasksTab = computed(() => !props.isPreview && !!task.value && (sourceCan(task.value.source, 'subtasks') || asksSubItems.value));
const subtaskProgressNow = computed(() => subtaskProgress(hasSubtasksTab.value ? task.value?.subtasks : undefined));
const tabs = computed<{ label: string; value: DetailTab; slot: DetailTab }[]>(() => [
  ...(hasSubtasksTab.value ? [{ label: t('task.subtasks.tab'), value: 'subtasks' as const, slot: 'subtasks' as const }] : []),
  ...(hasNotesTab.value ? [{ label: t('task.field.notes'), value: 'notes' as const, slot: 'notes' as const }] : []),
]);
/** The tab the pane opens on (D1): Teilaufgaben when the task has sub tasks, else Notiz when it has a note, else Teilaufgaben (or the one tab there is) */
function openingTab(): DetailTab {
  const current = task.value;
  if (hasSubtasksTab.value && (current?.subtasks?.length || !current?.notes || !hasNotesTab.value)) return 'subtasks';
  return 'notes';
}
const tab = ref<DetailTab>(openingTab());
watch(() => task.value?.id, () => { tab.value = openingTab(); });
// A tab that goes away while it is open (the sub-item question answered no) hands over to the other one
watch(tabs, (list) => { if (list.length > 0 && !list.some((item) => item.value === tab.value)) tab.value = list[0]!.value; });
// UTabs has no label prop for its list: name the tab list for assistive tech (as /settings/topics does)
const tabsRoot = ref<{ $el: HTMLElement } | null>(null);
watch(tabsRoot, (root) => root?.$el?.querySelector?.('[data-slot="list"]')?.setAttribute('aria-label', t('task.detail.tabsLabel')), { flush: 'post' });

// Updates
function updateTitle(newTitle: string) {
  if (newTitle.trim()) {
    updateAndSync({ title: newTitle.trim() });
  }
}

function updateNotes(newNotes: string | number | null) {
  const notesStr = newNotes === null ? null : String(newNotes).trim();
  updateAndSync({ notes: notesStr || null });
}

function updatePriority(newPriority: number) {
  updateAndSync({ priority: newPriority });
}

/**
 * The shared topic editor (#430) opened from a row of the picker's edit mode (#443): the picker has already closed (and
 * its row blurred, so Reka does not hand focus back to the trigger), the editor appears under the property row (inline
 * at >=768px, a nested drawer below) and takes focus itself. A rename rewrites this task too (the store pass), so
 * nothing is left on the old name. Closing returns focus to the row's picker trigger.
 */
const editing = ref<{ kind: NameKind; name: string } | null>(null);
function openEditor(kind: NameKind, name: string) {
  editing.value = { kind, name };
}
function closeEditor() {
  const kind = editing.value?.kind;
  editing.value = null;
  if (!kind) return;
  void nextTick(() => document.querySelector<HTMLElement>(`[data-testid="task-${kind}-select"]`)?.focus());
}

function updateTopic(newTopic: string | null) {
  updateAndSync({ topic: newTopic?.trim() || null });
}

function handleCreateTopic(newTopic: string) {
  propertyOptionsStore.addTopicOption(newTopic);
  updateTopic(newTopic);
}

function updateActivity(newActivity: string | null) {
  updateAndSync({ activity: newActivity?.trim() || null });
}

function handleCreateActivity(newActivity: string) {
  propertyOptionsStore.addActivityOption(newActivity);
  updateActivity(newActivity);
}

function updateCustomField(key: string, value: TaskCustomValue) {
  // A configured property the task has no entry for yet is only a displayed row in customList
  const source = task.value?.custom?.[key] ?? customList.value.find((entry) => entry.key === key);
  if (!source) {
    if (import.meta.dev) {
      console.warn(`[TaskDetailContent] Custom field key "${key}" not found in task.custom or customList`);
    }
    return;
  }

  const newCustom = applyCustomValue(task.value?.custom, source, value);
  if (newCustom) updateAndSync({ custom: newCustom });
}

// Timebox Suggestion
const timeboxSuggestion = ref<{ suggestedMinutes: number; matchDescription: string } | null>(null);

// Update suggestion when relevant fields change
watch([() => task.value?.title, () => task.value?.activity, () => task.value?.topic], () => {
  if (task.value) {
    const suggestion = calculateSuggestion(task.value.title, task.value.activity, task.value.topic);
    timeboxSuggestion.value = suggestion;
  }
}, { immediate: true });

const { formatDateTime } = useLocaleFormat();

function formatDate(dateString: string | Date | null | undefined) {
  if (!dateString) return '—';
  // The date alone (#846): the time of day answers no question here and makes the footer line longer
  return formatDateTime(dateString, 'mediumDate');
}

// Source URL (#303): derived from source + externalId, null for Local and a pending create
const sourceUrl = computed(() => (task.value ? sourceTaskUrl(task.value) : null));

// Action row (#244): open in source, move to source, Delete
const actionProps = computed(() => ({
  openLabel: sourceUrl.value && taskSource.value ? t('task.detail.openIn', { source: taskSource.value }) : null,
  moveTargets: moveTargets.value,
  deleteLabel: sourceCan(task.value?.source ?? 'local', 'remove') ? t(deleteLabelKey(task.value?.source ?? 'local')) : null,
}));

function openSource() {
  if (sourceUrl.value) void openExternal(sourceUrl.value);
}

const toast = useToast();
const { handleError } = useErrorHandler();

/** Copies the stable task id (#846: it is shown nowhere in the sheet); a failure is reported, a success confirmed with a short toast, as "Titel kopieren" does */
async function copyId() {
  if (!task.value) return;
  try {
    await navigator.clipboard.writeText(task.value.id);
  } catch (error) {
    handleError(error instanceof Error ? error : String(error), 'copy_id');
    return;
  }
  toast.add({ title: t('task.contextMenu.idCopied'), duration: 2500 });
}
</script>
