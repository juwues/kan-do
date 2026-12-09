<!--
@component BoardColumn
@kind compound
@category layout
@description Column component for the kanban board that displays tasks of a specific status
@usage Used within the main board layout to organize tasks by their status
@avoid Not for the Jetzt column, whose single card has its own content (BoardColumnProgressContent); not a drop target on its own (ColumnDropZone).
@responsibility
- Displays tasks of a specific status (Today, Doing, Waiting, Done)
- Grouped columns: renders each group of 2+ as a collapsed TaskStack or, once expanded, as a header
  row (#148) and ordinary sortable cards (#147); owns the outside-click/Escape/"Schließen" collapse
  of its stacks
- Renders dedicated progress bar section for Progress column (separate from task list)
- Provides header with status information
- Enables task addition for the Open column (#248): the header's round add button asks the add slot, the draft host at the start of the list, to open; the draft card enters at the top (#125). Cancel returns focus to the header button
- Handles visual states for different statuses and empty states
- Offen on "Alle" (#797), headed "Für heute": lists everything planned for today. Behind its own cards come the Jetzt card and the Wartet cards (`todayExtras`; on a full day they stand above the capacity line, whose count their time is part of, #817), each with a status badge and each still a sortable of its own status; the headline counts them and the column is not empty while it holds one. The capacity line (below the extras, #817), the add slot and the sorting stay on Offen's own cards
- `top` slot (Offen on "Alle", #573 case 2): a zero-height sticky host under the app bar for the capacity echo of a line above the window
- Offen on Heute, empty while tasks of today's block ("Von gestern", #741) wait under "Alle" (#356): one muted sentence with a link to "Alle"; the guides below and the Jetzt placeholder of a board that never used Jetzt (#853) are the only other exceptions, every other empty column stays blank
- Offen on Heute with no task in any column (#761, #853): the board's empty state (BoardEmptyState: icon, "Was steht heute an?", one muted line and the green button "Aufgabe hinzufügen", which opens the add slot, the header button's flow). The line names "Alle" as a link while tasks wait there (#802), the connection when one exists without tasks, else it only invites. The header's round add button is away while it shows. Gone while a draft is open, a drag runs or the yesterday note shows, and not shown before the board's first load has ended (`lib/boardSettled.ts`)
- `list-start` slot: content at the start of the list, above the cards (Board.vue puts BoardPlanNote `column` there for Offen: the one-time note of "Alle" as plain text where the picked tasks land, #741)
- Erledigt drop target (#124): a light green wash under the list and a one-line hint while a card
  from another column hovers it
-->
<template>
  <div
    :id="columnId"
    ref="columnEl"
    class="column group/column relative flex flex-col"
    :class="columnClasses"
    :data-status="statusAttr"
  >
    <!-- The topic focus bar on the phone (#608): the first item of the page, scrolls away with the list -->
    <slot name="head" />
    <!-- Offen on "Alle": the capacity echo for a line above the window (#573 case 2); a zero-height sticky host, so it takes no room -->
    <div v-if="$slots.top" class="column-top-dock">
      <slot name="top" />
    </div>
    <board-column-header
      ref="headerRef"
      :title="computedHeadline"
      :title-suffix="headlineSuffix"
      :title-fade-key="taskStatus === TaskStatus.Open ? place : undefined"
      :marker="headerMarker"
      :status="taskStatus"
      :task-count="tasks.length + extraItems.length"
      :is-empty="isEmpty && !hasGaps"
      :show-add="showAddButton"
      :add-disabled="(addSlotRef?.isDrafting ?? false) || (addSlotRef?.blockedByOtherCard ?? false)"
      @add="addSlotRef?.open()"
    />

    <!-- Spacer with centered Sorting Control (Erledigt: the drop hint while a card hovers it, #124) -->
    <!-- pb-1.5 (#1099): the title leaves more air under its letters than the first card above its edge, so the control sits 3 px above the row's middle and the gaps above and below its letters are equal -->
    <div class="relative flex h-10 items-center justify-center pb-1.5">
      <column-sorting-control
        v-if="!isProgressColumn && tasks.length >= 2"
        :open="isSortingOpen"
        :suppressed="props.isDragging"
        :status="taskStatus"
        :sorting="columnSorting"
        @change="handleSortingChange"
        @open-change="(open) => isSortingOpen = open"
      />
      <Transition name="done-drop-hint">
        <p
          v-if="isDoneDropTarget"
          class="done-drop-hint absolute inset-x-0 truncate px-3 text-center text-sm font-medium text-success-800"
        >
          {{ t('board.dropToComplete') }}
        </p>
      </Transition>
    </div>

    <!-- "Gestern erledigt" note for tasks finished before today (bounded height, one action) -->
    <Transition name="yesterday-note">
      <board-column-yesterday-note
        v-if="isDoneColumn && tasksDonePrevious.length > 0"
        :tasks="tasksDonePrevious"
        :class="{ 'task-list--leaving': boardStore.doneLeaving }"
        @acknowledge="handleArchive"
      />
    </Transition>
    
    <!-- Progress Column Content -->
    <board-column-progress-content
      v-if="isProgressColumn"
      ref="progressListRef"
      :tasks="dndTasks"
      :list-id="listId"
      :is-dragging="props.isDragging"
      :drag-state="dragState"
      :task-status="taskStatus"
      :gaps="columnGaps"
      :placeholder="props.jetztPlaceholder"
      @open-task="openTask"
    />
    
    <!-- Other columns: standard layout -->
    <div
      v-else
      :id="listId"
      ref="standardListRef"
      :data-task-status="taskStatus"
      class="task-list min-h-[150px] overflow-visible px-3 text-center md:px-10"
      :class="{ 'task-list--stacking': isGroupingActive, 'task-list--leaving': isDoneColumn && boardStore.doneLeaving, 'task-list--end-footer': isDoneColumn && !!$slots.footer && !props.isDragging, 'flex-1': !isOpenColumn || props.isDragging }"
      :data-stack-mode="isGroupingActive ? 'true' : null"
      @pointermove="handlePointerMove"
      @pointerleave="handlePointerLeave"
      @focusin="handleFocusIn"
      @focusout="handleFocusOut"
    >
      <!-- Offen is empty on Heute while yesterday's cards wait under "Alle" (#356): one muted sentence with the way there.
           The fresh start took them off the board in one go (the user's click, #387), so this one empty column is not blank (#334, Pattern line) -->
      <p
        v-if="showYesterdayNote"
        class="open-yesterday-note text-body text-muted"
        data-testid="open-yesterday-note"
      >
        <i18n-t keypath="board.yesterdayUnderAll" :plural="props.yesterdayCount" scope="global">
          <template #n>{{ props.yesterdayCount }}</template>
          <template #all>
            <ULink :to="allLocation" data-testid="open-yesterday-link">{{ t('nav.all') }}</ULink>
          </template>
        </i18n-t>
      </p>
      <!-- An empty board on Heute (#761, #853): the empty state with the one way to start. Its line names "Alle" only while
           tasks wait there (#802), and the connection when one exists without tasks -->
      <BoardEmptyState
        v-if="showEmptyHint"
        icon="i-ph-sun-horizon-light"
        :lead="t('board.emptyOpenHint')"
        :action="t('board.addTask')"
        data-testid="open-empty-hint"
        @add="addSlotRef?.open()"
      >
        <i18n-t v-if="props.tasksUnderAll" keypath="board.emptyBoard.today.underAll" scope="global">
          <template #all>
            <ULink :to="allLocation" data-testid="open-empty-all-link">{{ t('nav.all') }}</ULink>
          </template>
        </i18n-t>
        <template v-else-if="emptySource">{{ t('board.emptyBoard.today.connected', { source: emptySource }) }}</template>
        <template v-else>{{ t('board.emptyBoard.today.plain') }}</template>
      </BoardEmptyState>
      <!-- The start of the list, above the cards (Offen on "Alle": the one-time planning note, #741) -->
      <slot name="list-start" />
      <!-- Add slot (Open column only, #125, #248): the draft host at the start of the list. It has no box while no draft is
           open (no gap above the first card); the header button opens it. Inside the flex container so gap spacing applies -->
      <add-task-slot
        v-if="showAddSlot"
        ref="addSlotRef"
        :status="TaskStatus.Open"
        :label="t('board.addTask')"
        :show-button="false"
        :hidden="props.isDragging"
        :in-card="true"
        :planned="true"
        :focus-fallback="addFocusFallback"
      />
      <!-- One flat list of items: ungrouped cards, then (grouped) a collapsed stack or the cards of an
           expanded one in its place (#147), or (ungrouped mode) every task in order. "Für heute" on "Alle" (#797, #817) adds the
           Jetzt card and the Wartet cards, each a sortable of its own status with a status badge: behind Offen's own cards,
           above the capacity line when the day is full (their time is counted first). One list, one key per item, so a card
           that the line moves across keeps its node; one root node per item, like every list item -->
      <board-column-item
        v-for="entry in listEntries"
        :key="entry.item.key"
        :item="entry.item"
        :task-status="entry.status"
        :static-mode="props.staticMode"
        :today-extra="entry.todayExtra"
        @open="openTask"
        @expand="expandStack"
        @close-stack="closeStack"
      />
      <!-- Droppable sentinel: ensures dnd-kit can accept drops even when the column is empty -->
      <column-drop-zone :task-status="taskStatus" :is-empty="isEmpty" />
    </div>
    <!-- Footer slot for column-specific bottom content (e.g., add button in Open column, sync controls in Done column) -->
    <div v-if="$slots.footer" class="column-footer">
      <slot name="footer" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { focusFirstAvailable } from "~/utils/focusRecovery";
import { ref, computed, nextTick, watch } from "vue";
import type { PropType } from "vue";
import { useI18n } from "vue-i18n";
import BoardColumnProgressContent from "~/components/board/BoardColumnProgressContent.vue";
import BoardColumnYesterdayNote from "~/components/board/BoardColumnYesterdayNote.vue";
import AddTaskSlot from "~/components/board/AddTaskSlot.vue";
import BoardEmptyState from "~/components/board/BoardEmptyState.vue";
import { boardSettled } from "~/lib/boardSettled";
import { integrationLabel } from "~/lib/taskSources";
import ColumnSortingControl from "~/components/board/ColumnSortingControl.vue";
import BoardColumnItem from "~/components/board/BoardColumnItem.vue";
import ColumnDropZone from "~/components/board/ColumnDropZone.vue";
import { TaskStatus } from "~/types/taskStatus";
import type { Task } from "~/types/task";
import type { GroupKey, LaneKey } from "~/types/boardGrouping";
import { laneIdOf, splitIntoLanes,
  getGroupLabel,
  getRenderedTaskOrder,
  getStackKeys,
  groupTasksByKey,
  isGroupingActiveFor } from "~/utils/taskGrouping";
import type { ColumnItem } from "~/types/columnItem";
import type { SortField, SortDirection } from "~/types/state";
import { buildColumnItems, withCapacityItem } from "~/utils/columnItems";
import { useDayCapacity } from "~/composables/useDayCapacity";
import { useOpenCapacityLine } from "~/composables/useOpenCapacityLine";
import { useBoardPlace } from "~/composables/useBoardPlace";
import { boardPlaceLocation, openColumnTitleKey } from "~/lib/boardPlace";
import { useTasksStore } from "~/store/tasks";
import { useBoardStore } from "~/store/board";
import { useBoardDragState } from "~/composables/useBoardDragState";
import { useBoardGlide } from "~/composables/useBoardGlide";
import { useStackExpansion } from "~/composables/useStackExpansion";
import { useStackMotion } from "~/composables/useStackMotion";
import { useDeletedGaps } from "~/composables/useDeletedGaps";
import { useColumnStackCollapse } from "~/composables/useColumnStackCollapse";
import { useFeatureFlags } from "~/utils/featureFlags";

defineOptions({ name: "BoardColumn" });

const { t } = useI18n();
const tasksStore = useTasksStore();
const boardStore = useBoardStore();
const { dragState } = useBoardDragState();
const { around } = useBoardGlide();
const { basePath, isAll, place } = useBoardPlace();
const allLocation = boardPlaceLocation('all');

const isSortingOpen = ref(false);

const props = defineProps({
  /** Optional override; defaults to the localized column title for the status. */
  headline: {
    type: String,
    default: undefined,
  },
  /** Offen only (#356, #387, #469): how many tasks of today's fresh start (from Jetzt, Offen and Wartet) still wait in the panel under "Alle"; 0 for every other column. */
  yesterdayCount: {
    type: Number,
    default: 0,
  },
  /** Offen only (#802): tasks wait under "Alle"; the empty board then adds a second line leading there. */
  tasksUnderAll: {
    type: Boolean,
    default: false,
  },
  /** Offen on "Alle" only (#797): the Jetzt card and the Wartet cards planned for today, listed behind Offen's own cards; empty everywhere else. */
  todayExtras: {
    type: Array as PropType<Task[]>,
    default: () => [],
  },
  /** Jetzt only (#853): the dashed placeholder may show (Offen holds a card and no card was ever in Jetzt). */
  jetztPlaceholder: {
    type: Boolean,
    default: false,
  },
  /** Offen only (#761): no task in any column of Heute; the empty Offen then asks what is on today. */
  boardEmpty: {
    type: Boolean,
    default: false,
  },
  staticMode: {
    type: Boolean,
    default: false,
  },
  tasks: {
    type: Array as PropType<Task[]>,
    default() {
      return [];
    },
    // not required due to default
  },
  taskStatus: {
    type: Number as PropType<TaskStatus>,
    required: true,
  },
  isDragging: {
    type: Boolean,
    required: true,
  },
  muteOthers: {
    type: Boolean,
    default: false,
  },
  groupingEnabled: {
    type: Boolean,
    default: false,
  },
  groupingKey: {
    type: String as PropType<GroupKey | null>,
    default: null,
  },
  /** Offen only (#1131): what the place's lanes split the list by; `off` everywhere else */
  laneKey: {
    type: String as PropType<LaneKey>,
    default: "off",
  },
});

/**
 * Generates the column's DOM ID based on task status.
 */
const computeColumnId = (): string =>
  "column-" + TaskStatus[props.taskStatus].toLowerCase();

const columnId = computed(computeColumnId);

/**
 * Generates the task list's DOM ID based on task status.
 */
const computeListId = (): string =>
  "column-" + TaskStatus[props.taskStatus].toLowerCase() + "-list";

const listId = computed(computeListId);

/**
 * Whether this column represents the Done status.
 */
const computeIsDoneColumn = (): boolean => props.taskStatus === TaskStatus.Done;

const isDoneColumn = computed(computeIsDoneColumn);

/**
 * Whether this column represents the Open status.
 */
const isOpenColumn = computed(() => props.taskStatus === TaskStatus.Open);

/**
 * Whether this column represents the Progress status.
 */
const computeIsProgressColumn = (): boolean => props.taskStatus === TaskStatus.Progress;

const isProgressColumn = computed(computeIsProgressColumn);

// dndTasks: use props.tasks directly - dnd-kit manages its own DOM order optimistically
const dndTasks = computed(() => props.tasks);

const standardListRef = ref<HTMLElement | null>(null);
const progressListRef = ref<{ listEl: HTMLElement | null } | null>(null);

const columnSorting = computed(() => {
  return boardStore.columnByTaskStatus(props.taskStatus)?.sorting;
});

// A new sort option that reorders the cards glides them to their new places (#1111, `useBoardGlide`); the cards that stay put do not move
const handleSortingChange = (field: SortField, direction: SortDirection) => {
  void around(() => boardStore.setColumnSorting(props.taskStatus, field, direction));
};

/**
 * Tasks done before today (archivable)
 */
const tasksDonePrevious = computed(() => {
  if (!isDoneColumn.value) return [];
  return tasksStore.tasksDonePrevious;
});

/**
 * Emit event for archive action (handled by parent)
 */
const emit = defineEmits<{
  archive: [];
}>();

/**
 * Acknowledges the yesterday note. The note (and its focused button) leaves the DOM, so focus
 * moves to the Done list, or to the column heading when today has no wins yet.
 */
const handleArchive = () => {
  emit("archive");
  // The focused button is leaving with the note: hand focus to the list, else the heading.
  void nextTick(() => {
    focusFirstAvailable([
      () => (props.tasks.length > 0 ? standardListRef.value : null),
      () => document.querySelector<HTMLElement>(`#${columnId.value} h2`),
      () => document.getElementById(columnId.value),
    ]);
  });
};

const isGroupingActive = computed(() =>
  isGroupingActiveFor(props.taskStatus, props.groupingEnabled, props.groupingKey),
);

/**
 * Groups tasks by the selected property when grouping is active.
 * Returns a Map where keys are group identifiers (e.g., "High", "Work")
 * and values are arrays of tasks belonging to each group.
 * 
 * Tasks without values for the grouping property are excluded
 * (buildColumnItems renders them as individual cards).
 */
const groupedTasks = computed<Map<string, Task[]>>(() => {
  if (!isGroupingActive.value || !props.groupingKey) {
    return new Map();
  }
  return groupTasksByKey(props.tasks, props.groupingKey);
});

/** The group key the column renders with, or null when it is not grouped */
const activeGroupKey = computed<GroupKey | null>(() => (isGroupingActive.value ? props.groupingKey : null));

// ---- Stack expansion (#147) ----
// A group of 2+ is a collapsed TaskStack until it is expanded; then its members render here as
// ordinary sortable cards in place of the stack. Which groups are expanded is in-memory state per
// column (useStackExpansion), also read by useBoardDndKit for the drop mapping.
const stacks = useStackExpansion();
// Expand/collapse motion (#197): visual only, played by the two gestures below (never by prune or
// collapseAll). The state change stays instant.
const columnEl = ref<HTMLElement | null>(null);
const stackMotion = useStackMotion({ columnEl, listEl: standardListRef });
const playStackMotion = () => void nextTick(stackMotion.play);
const expandedKeys = computed(() => stacks.expandedKeys(props.taskStatus));

/** Whether a task renders muted (focus mode); Jetzt is never muted */
const isTaskMuted = (task: Task): boolean => props.muteOthers && task.status !== TaskStatus.Progress;

/** The slots of cards deleted in this column inside their undo window (#422), placed by `buildColumnItems` */
const { gapsIn } = useDeletedGaps();
const columnGaps = gapsIn(props.taskStatus);
const hasGaps = computed(() => columnGaps.value.length > 0);

/**
 * The column's list, one entry per rendered element, top to bottom (buildColumnItems): a collapsed
 * group of 2+ is one stack, an expanded one a header row (#148) and its members as cards.
 */
const baseItems = computed<ColumnItem[]>(() =>
  buildColumnItems({
    tasks: props.tasks,
    groupKey: activeGroupKey.value,
    expandedKeys: expandedKeys.value,
    groupLabel,
    isMuted: isTaskMuted,
    groups: groupedTasks.value,
    gaps: columnGaps.value,
    laneKey: isOpenColumn.value ? props.laneKey : "off",
  }),
);

// The Offen list of the live board carries the capacity divider (#132) behind the item that fills the day
const { lineAfterKey } = useDayCapacity(baseItems, () => isOpenColumn.value && !props.staticMode);
const columnItems = computed<ColumnItem[]>(() => withCapacityItem(baseItems.value, lineAfterKey.value));

/** Where "Für heute" on "Alle" stands them (#817): behind Offen's own cards, and above the capacity line when the day is full */
const extrasAt = computed(() => {
  const at = columnItems.value.findIndex((item) => item.kind === "capacity");
  return at === -1 ? columnItems.value.length : at;
});

/**
 * "Für heute" on "Alle" (#797): the Jetzt card, then the Wartet cards in the order the Wartet column renders them (grouped: its
 * groups kept together), as single cards. Each is a sortable of its own status, indexed among the cards of that status, so a
 * Wartet card can be sorted among the Wartet cards and nowhere else (`useBoardDndKit`).
 */
const extraItems = computed<{ item: ColumnItem; status: TaskStatus }[]>(() => {
  if (!isOpenColumn.value || props.todayExtras.length === 0) return [];
  const waitingKey = isGroupingActiveFor(TaskStatus.Waiting, props.groupingEnabled, props.groupingKey) ? props.groupingKey : null;
  const byStatus = [TaskStatus.Progress, TaskStatus.Waiting].map((status) => {
    const own = props.todayExtras.filter((task) => task.status === status);
    return status === TaskStatus.Waiting ? getRenderedTaskOrder(own, waitingKey).rendered : own;
  });
  const start = extrasAt.value;
  return byStatus.flatMap((own) => own.map((task, sortableIndex) => ({ task, sortableIndex }))).map(({ task, sortableIndex }, at) => ({
    status: task.status,
    item: {
      kind: "card" as const,
      key: task.id,
      task,
      muted: false,
      itemIndex: start + at,
      sortableIndex,
      fromStack: undefined,
      stackPosition: undefined,
      stackIndex: undefined,
      stackSize: undefined,
      stackLabel: undefined,
    },
  }));
});

type ListEntry = { item: ColumnItem; status: TaskStatus; todayExtra: boolean };

/** The task an item stands for in a lane: a card's, a stack's front, a header's first, a gap's deleted card; none for the line */
function laneTaskOf(item: ColumnItem): Task | null {
  if (item.kind === "card") return item.task;
  if (item.kind === "stack") return item.tasks[0] ?? null;
  if (item.kind === "stack-header") return item.firstTask;
  if (item.kind === "gap") return item.gap.task;
  return null;
}

/**
 * With lanes (#1131) "Für heute" on "Alle" puts its Jetzt and Wartet cards into their lane, behind that lane's own cards, so a
 * card never stands under another lane's label; a lane only they fill gets its label too. Lanes keep the order of
 * `splitIntoLanes` over all the cards; the capacity line stays behind the item it followed.
 */
function lanedEntries(key: Exclude<LaneKey, "off">): ListEntry[] {
  const byLane = new Map<string, { own: ListEntry[]; extras: ListEntry[] }>();
  const bucket = (id: string) => byLane.get(id) ?? byLane.set(id, { own: [], extras: [] }).get(id)!;
  let current = "";
  for (const item of columnItems.value) {
    if (item.kind === "lane") {
      current = item.key.slice("lane:".length);
      continue;
    }
    const task = laneTaskOf(item);
    const id = task ? laneIdOf(task, key) : current;
    current = id;
    bucket(id).own.push({ item, status: props.taskStatus, todayExtra: false });
  }
  for (const extra of extraItems.value) {
    const task = laneTaskOf(extra.item);
    if (task) bucket(laneIdOf(task, key)).extras.push({ item: extra.item, status: extra.status, todayExtra: true });
  }
  const shown = [...props.tasks, ...props.todayExtras];
  const entries: ListEntry[] = [];
  splitIntoLanes(shown, key).forEach((lane, index) => {
    const members = byLane.get(lane.id);
    if (!members) return;
    entries.push({ item: { kind: "lane", key: `lane:${lane.id}`, label: lane.label, first: index === 0, itemIndex: 0 }, status: props.taskStatus, todayExtra: false });
    entries.push(...members.own, ...members.extras);
  });
  return entries.map((entry, itemIndex) => ({ ...entry, item: { ...entry.item, itemIndex } }));
}

/** What the list renders, top to bottom: Offen's items up to the line, the extras of "Alle", the line and what follows it (#817) */
const listEntries = computed<ListEntry[]>(() => {
  const laneKey = isOpenColumn.value ? props.laneKey : "off";
  if (laneKey !== "off" && extraItems.value.length > 0) return lanedEntries(laneKey);
  const own = (item: ColumnItem) => ({ item, status: props.taskStatus, todayExtra: false });
  const shift = extraItems.value.length;
  return [
    ...columnItems.value.slice(0, extrasAt.value).map(own),
    ...extraItems.value.map((extra) => ({ item: extra.item, status: extra.status, todayExtra: true })),
    ...columnItems.value.slice(extrasAt.value).map((item) => own(shift === 0 ? item : { ...item, itemIndex: item.itemIndex + shift })),
  ];
});

// A group that drops below two tasks stops being a stack: forget its expansion. Grouping turned off
// or switched to another key: forget all of them.
watch(
  () => getStackKeys(props.tasks, activeGroupKey.value, groupedTasks.value),
  (keys) => stacks.prune(props.taskStatus, keys),
  { immediate: true },
);
watch([isGroupingActive, () => props.groupingKey], () => {
  stacks.collapseAll(props.taskStatus);
});

const stackCollapse = useColumnStackCollapse({
  listEl: standardListRef,
  hasExpanded: () => expandedKeys.value.length > 0,
  onOutsideClick: (keepKey) => closeStacks(expandedKeys.value.filter((key) => key !== keepKey), false),
  onEscape: () => closeStacks([...expandedKeys.value], true),
});

const groupLabel = (groupKey: string) =>
  getGroupLabel(groupKey, props.groupingKey, groupedTasks.value.get(groupKey)?.[0]);

const focusStackItem = (selector: string) => {
  void nextTick(() => {
    const el = standardListRef.value?.querySelector<HTMLElement>(selector);
    if (!el) return;
    // dnd-kit makes the wrapper focusable once its sortable registered; do not wait for that
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "0");
    el.focus({ preventScroll: true });
  });
};

/** Click, tap, Enter or Space on a collapsed stack. Keyboard focus follows into the first member. */
const expandStack = (groupKey: string, source: "pointer" | "keyboard", event?: MouseEvent) => {
  const members = groupedTasks.value.get(groupKey);
  if (!members || members.length < 2 || stackCollapse.isDragActive()) return;
  // The click that ends a drag is the drag's, not a request to expand (matched by event identity)
  if (event && stackCollapse.isDragClick(event)) return;
  stackMotion.capture(groupKey, "expand");
  stacks.expand(props.taskStatus, groupKey, source);
  playStackMotion();
  // Esc and the keyboard are not the hint for a pointer user: they get "Use Close to collapse"
  const message = source === "keyboard" ? "board.stack.opened" : "board.stack.openedPointer";
  stacks.announceStack(t(message, { group: groupLabel(groupKey), count: members.length }));
  if (source === "keyboard") {
    focusStackItem(`.task-wrapper[data-task-id="${CSS.escape(members[0]!.id)}"]`);
  }
};

/**
 * Collapses the given groups. With `restoreFocus` (Escape) focus returns to the stack control of the
 * group that holds focus, else of the one opened last. Only when focus is in this column's list or
 * lost (its member just left the DOM): Escape pressed from the app bar or another column leaves focus alone.
 */
const closeStacks = (keys: string[], restoreFocus: boolean) => {
  if (keys.length === 0) return;
  const focused = document.activeElement?.closest<HTMLElement>("[data-from-stack], [data-stack-header]");
  const active = document.activeElement;
  const focusIsHere = !active || active === document.body || !!standardListRef.value?.contains(active);
  const focusKey = restoreFocus && focusIsHere
    ? (keys.find((key) => key === (focused?.dataset.fromStack ?? focused?.dataset.stackHeader)) ?? keys[keys.length - 1]!)
    : null;
  stackMotion.capture(keys, "collapse");
  keys.forEach((key) => {
    const count = groupedTasks.value.get(key)?.length ?? 0;
    stacks.collapse(props.taskStatus, key);
    stacks.announceStack(t("board.stack.closed", { group: groupLabel(key), count }));
  });
  playStackMotion();
  if (focusKey !== null) {
    focusStackItem(`.task-stack[data-stack-key="${CSS.escape(focusKey)}"] .task-stack__control`);
  }
};

/**
 * "Schließen" in a group's header row. Keyboard: collapses it and returns focus to the stack, like
 * Escape. Mouse or touch: collapses only, focus stays where the pointer put it.
 */
const closeStack = (groupKey: string, source: "pointer" | "keyboard") => closeStacks([groupKey], source === "keyboard");

// The live Offen column says where its line sits, for the echo on "Alle" (#354)
const { publish: publishCapacityLine } = useOpenCapacityLine();
watch(columnItems, (items) => {
  if (isOpenColumn.value && !props.staticMode) publishCapacityLine(items);
}, { immediate: true });
// (after `groupLabel`: the first run builds the items, which name their groups)

const featureFlags = useFeatureFlags();

/**
 * The Open column's add slot is the draft host at the start of the list (#248): it exists on every live Open column,
 * so a draft opened another way (the sheet path) shows its card at the top too. It takes no space while idle.
 */
const showAddSlot = computed(() => isOpenColumn.value && !props.staticMode);

/**
 * The marker stroke (#469, one per view): Jetzt on "Heute" only. "Für heute" on "Alle" has none (user, #1129): the stroke
 * tied it to Jetzt, which sits on another level. Offen keeps the stroke's room without the stroke (`hidden`) on both places,
 * so its title and add button stand where they stood and the place move never shifts them
 */
const headerMarker = computed<'shown' | 'hidden' | undefined>(() => {
  if (props.taskStatus === TaskStatus.Progress) return 'shown'
  if (props.taskStatus === TaskStatus.Open) return 'hidden'
  return undefined
})

/**
 * The header's round add button: the flag gates it, not a draft opened another way. On "Alle" too (#941): the card
 * it opens makes a planned task for this column, while "Alle Aufgaben" has its own button for a not-planned one (#380).
 */
const showAddButton = computed(() => showAddSlot.value && featureFlags.openColumnAddButton && !showEmptyHint.value);

/** The connected app's name for the empty state's line (#853); null on a board without a connection. */
const emptySource = computed(() => {
  const source = boardStore.connectedIntegrations[0];
  return source ? integrationLabel(source) : null;
});

const headerRef = ref<{ addButtonEl: () => HTMLElement | null } | null>(null);
/** Where focus goes after a cancelled draft: the header's button, or the empty state's button while that one is away (#853) */
const addFocusFallback = () =>
  headerRef.value?.addButtonEl() ?? columnEl.value?.querySelector<HTMLElement>('[data-testid="board-empty-add"]') ?? null;
const addSlotRef = ref<{ open: () => void; isDrafting: boolean; blockedByOtherCard: boolean } | null>(null);

// Hover/focus handlers kept as no-ops for template compatibility
const handlePointerMove = () => {};
const handlePointerLeave = () => {};
const handleFocusIn = () => {};
const handleFocusOut = () => {};

/**
 * Computes the displayed headline (the empty-Wartet question mark is `headlineSuffix`).
 */
const computeHeadline = (): string => {
  return props.headline ?? defaultHeadline();
};

/** The "?" of an empty Wartet: the header hangs it out of the flow so the title box keeps its width (#660) */
const headlineSuffix = computed(() =>
  props.taskStatus === TaskStatus.Waiting && props.tasks.length < 1 && !hasGaps.value ? t("board.emptyWaitingSuffix") : undefined,
);

/**
 * Localized column title for the current status.
 */
const defaultHeadline = (): string => {
  switch (props.taskStatus) {
    // "Für heute" on "Alle", "Offen" on "Heute" (#375); the header fades between the two with the place move
    case TaskStatus.Open: return t(openColumnTitleKey(place.value));
    case TaskStatus.Progress: return t("board.columns.progress");
    case TaskStatus.Waiting: return t("board.columns.waiting");
    case TaskStatus.Done: return t("board.columns.done");
    default: return "";
  }
};

const computedHeadline = computed(computeHeadline);

// Muting behavior is provided by parent via `muteOthers` prop

/**
 * Whether this column contains no tasks.
 */
const computeIsEmpty = (): boolean => props.tasks.length < 1 && props.todayExtras.length < 1;

const isEmpty = computed(computeIsEmpty);

/**
 * The sentence in an empty Offen on Heute: only while the column holds no card (and no deleted-card gap, no draft, no
 * drag) and tasks of today's group are left. On "Alle" the group itself is beside the column, so Offen stays blank.
 */
const showYesterdayNote = computed(() =>
  isOpenColumn.value && !props.staticMode && !isAll.value && isEmpty.value && !hasGaps.value
  && !props.isDragging && !(addSlotRef.value?.isDrafting ?? false) && props.yesterdayCount > 0);

/**
 * The empty state of an empty board (#761, #853): where the yesterday note does not show, with the same guards, and not before
 * the board's first load has ended (a connection's tasks are not announced as missing while they are fetched). The header's round
 * add button is away while it shows: its green button is the add.
 */
const showEmptyHint = computed(() =>
  props.boardEmpty && boardSettled(boardStore.connectedIntegrations.length) && isOpenColumn.value && !props.staticMode && !isAll.value && isEmpty.value && !hasGaps.value
  && !props.isDragging && !(addSlotRef.value?.isDrafting ?? false) && !showYesterdayNote.value);

/**
 * Navigates to the task detail view
 */
const openTask = (id: string) => {
  if (props.staticMode) {
    return;
  }
  // Under the place that shows (#354): a sheet opened on "Alle" closes back to "Alle"
  navigateTo({ path: `${basePath.value}/${id}` });
};

/**
 * Resolves the list element for external use (e.g. gradient position calculation).
 */
const getListElement = (): HTMLElement | null => {
  if (isProgressColumn.value) {
    return progressListRef.value?.listEl ?? null;
  }
  return standardListRef.value ?? null;
};

defineExpose({ getListElement });

const statusAttr = computed(() => TaskStatus[props.taskStatus].toLowerCase());

/**
 * Erledigt is the drop target of a card from another column (#124): wash + hint. A drag that
 * starts in Erledigt itself only reorders, so it shows neither.
 */
const isDoneDropTarget = computed(
  () =>
    isDoneColumn.value &&
    dragState.value.isDragging &&
    dragState.value.hoverTargetStatus === TaskStatus.Done &&
    dragState.value.sourceStatus !== TaskStatus.Done,
);

/**
 * Computed CSS classes for column state
 */
const columnClasses = computed(() => ({
  'column-empty': isEmpty.value && !hasGaps.value,
  'is-done-drop-target': isDoneDropTarget.value,
  'dragover': dragState.value.isDragging && dragState.value.hoverTargetStatus === props.taskStatus,
}));
</script>

<style scoped>
/* ========================================
 * ERLEDIGT DROP TARGET (#124)
 * A light green wash on the column itself, so it sits under the list and the Gestern note and
 * covers the scrolled content on mobile. It fades on the column, never on .board (DnD invariant).
 * ======================================== */
.column[data-status="done"] {
  border-radius: var(--task-card-radius);
  transition: background-color var(--done-wash-duration) var(--ease-standard);
}

.column[data-status="done"].is-done-drop-target {
  background-color: var(--done-wash);
}

/* Header in the 800 step on the wash (~5.7:1) */
.column[data-status="done"].is-done-drop-target :deep(.column-header h2) {
  color: var(--ui-color-success-800);
}

/* Empty Erledigt: the ColumnDropZone ghost is the landing slot; tinted so it reads on the wash */
.column[data-status="done"].is-done-drop-target :deep(.column-drop-zone__ghost) {
  background-color: color-mix(in oklab, var(--ui-color-success-700) 16%, transparent);
}

.done-drop-hint-enter-active,
.done-drop-hint-leave-active {
  transition: opacity var(--done-wash-duration) var(--ease-standard);
}

.done-drop-hint-enter-from,
.done-drop-hint-leave-to {
  opacity: 0;
}

@media (--phone) {
  .column[data-status="done"] {
    border-radius: 0;
  }
}

/* Reduced motion: wash, header colour (BoardColumnHeader) and hint all read this duration */
@media (prefers-reduced-motion: reduce) {
  .column[data-status="done"] {
    --done-wash-duration: 0ms;
  }
}

/* Day close (#292): the Erledigt list fades out before its tasks are archived (useDayClose; none under reduced motion, it
   does not set the flag then). Opacity only, on the list, so cards, stacks and gaps leave together without touching dnd-kit; the yesterday note fades with them. */
.task-list--leaving {
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--duration-base) var(--ease-standard);
}

/* ========================================
 * COLUMN FOOTER
 * ======================================== */
.column-footer {
  position: sticky;
  /* 0 on every size: on the phone #column-done already pads its bottom by the bar offset (board.css), which shrinks
     the sticky view; adding --phone-bar-offset again pinned the CTA ~72px too high (AddTaskSlot does the same) */
  bottom: 0;
  display: flex;
  justify-content: center;
  padding: 1rem 0 var(--column-footer-pad-bottom, 1rem);
  /* Above the cards (z-index 100 + index, board.css) so the sticky CTA is never painted under a card; below the
     stack control (500) and the focus overlay's lift (1100, board-focus-overlay.css) */
  z-index: var(--z-column-footer);
}

/* Phone (#297): the CTA is the end of the list, not an overlay above the app bar: the footer follows the last card (the column
   page's bottom padding already clears the bar) and its content takes the cards' width (Board.vue) */
@media (--phone) {
  .column-footer {
    position: static;
  }

  /* The list stops stretching to the page's height while the footer follows it, so the CTA sits right under the last card
     instead of at the bottom of the page; a drag restores the stretch (the whole page is the drop target, as in Offen) */
  .task-list--end-footer {
    flex: 0 0 auto;
  }
}
</style>
