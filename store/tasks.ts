import { defineStore, acceptHMRUpdate  } from "pinia";
import { ref, computed, type Ref } from "vue";
import type { CreateUncertain, PendingClear, PendingMove, PendingSync, Subtask, Task } from "@/types/task";
import { TaskStatus } from "~/types/taskStatus";
import { useBoardStore } from "./board";
import { useTrashStore } from "./trash";
import { useToday } from "~/composables/useToday";
import { usePropertyOptionsStore } from "./propertyOptions";
import type { PendingTimeUpdate } from "@/types/pendingTimeUpdate";
import { createPendingTimeUpdate, shouldCleanupPendingUpdate } from "@/types/pendingTimeUpdate";
import type { CustomPropertyIndex } from "~/types/customPropertyIndex";
import { extractValueKey, createCustomPropertyIndex } from "~/types/customPropertyIndex";
import type { SortField, SortDirection } from "~/types/state";
import { mapHelpers, setHelpers } from "~/utils/mapHelpers";
import type { CarryOverEntry } from "~/utils/carryOver";
import { advanceCarryOverEntry, createCarryOverEntry, localDateKey } from "~/utils/carryOver";
import { MARKER_MODEL, canBeOffToday, dropStaleMarkers, isNotPlanned, markerSurvives, sourceHoldSurvives } from "~/lib/taskPlanning";
import { isValidDayKey } from "~/utils/recapDay";
import { isKnownSource } from "~/utils/sourceMeta";
import type { IntegrationSourceId, SourceId } from "~/types/taskSource";
import { disarmTaskTimer } from "~/lib/taskTimers";
import { isLandedCandidate } from "~/lib/createLookup";
import { discardLiveSeconds, liveSecondsOf } from "~/lib/liveTime";
import { sanitizeTimerWriter, type TimerWriter } from "~/lib/timerWriter";
import { generateTaskId, legacyTaskSource, normalizePendingDeletes, normalizeTasks, sourceCan, sourceSyncsTime } from "~/lib/taskSources";
import { applySubtaskWrite, copySubtask, generateSubtaskId, mergeFetchedSubtasks, originSubtaskPagesOf, subtaskPagesOf, type SubtaskWrite } from "~/lib/subtasks";
import { DEFAULT_PRIORITY, normalizePriority } from "~/lib/priority";
import { startOfLocalDay, wroteOf } from "~/lib/remindersSource";
import { renameField, type NameKind } from "~/lib/topicNames";
import { reviveDate, revivePendingDeletes, revivePendingTimeUpdates, reviveTaskDates } from "~/lib/taskDates";

/** How long a restored task survives a fetch that does not contain it (#422, D5). */
export const RESTORE_GUARD_MS = 60_000;

/**
 * A delete waiting for its upstream commit (#99). `waiting`: inside the undo window;
 * `queued`: the window has passed but the upstream call has not succeeded yet (offline, app closed).
 */
export interface PendingTaskDelete {
  taskId: string;
  /** Snapshot for undo and for restoring after a failed upstream delete; its `source` decides which integration receives the delete. */
  task: Task;
  carryOver: CarryOverEntry | null;
  state: 'waiting' | 'queued';
  requestedAt: number;
  /**
   * The column the task was in (#422). The trash entry made when the window closes and the gap that holds
   * the card's place both need it after the snapshot's status may have been rewritten. Absent on a delete
   * persisted before the trash: its status is read from the snapshot.
   */
  fromStatus?: TaskStatus;
  /**
   * Where the card's gap sits (#422): `afterId` is the card or gap that precedes it in the column as it was
   * displayed (`null` = first; an id that is no longer in the column falls back to the column end),
   * `height` the card's measured height in px (`null` when it could not be measured). Absent on a delete
   * persisted before the trash: no gap is rendered then. `afterId` undefined = the column end (the card
   * was on the board's DOM neither as a card nor as a member of a collapsed stack). A member of a collapsed
   * stack anchors at a member that stays and takes the stack's height (#433). `fromLaneStart` (#1157) is the lane start
   * key the gap hung on before its lane's label left with the lane's last card: an undo of that card hangs the gap on it
   * again. A re-anchor to another item keeps it (`withAfterId`: the gap stands in the same place); only the undo
   * itself clears it (`restoreLaneAnchors` builds its own slot).
   */
  slot?: { afterId?: string | null; height: number | null; fromLaneStart?: string };
  /** The task's index in its column's manual order at delete time: an undo puts it back there (#422). */
  orderIndex?: number | null;
  /**
   * A removal request of this delete went out (#1076: the page or a sub-item page may be in the source's trash, the
   * answer may have been lost). A restore of a queued delete with it takes the source's restore instead of only cancelling
   * locally. Only a literal `true` counts: absent (data from before it) or malformed reads as nothing sent.
   */
  sent?: true;
}

export interface IUpdateStatusPayload {
  taskId: string;
  status: TaskStatus;
}

export interface IUpdateTimeSpentPayload {
  taskId: string;
  timeSpentSeconds: number;
}

/**
 * Helper function for sorting tasks by their order in columns.
 * Uses a Map for O(1) lookups instead of O(n) findIndex per comparison.
 */
const sortByTaskIdOrder = (
  taskIdOrder: Array<string>,
  tasks: Task[],
): Task[] => {
  // Build index map once: O(n)
  const orderMap = new Map(taskIdOrder.map((id, i) => [id, i]));
  
  // Sort using O(1) lookups: O(n log n) total instead of O(n² log n)
  return [...tasks].sort((a, b) => {
    const aIndex = orderMap.get(a.id) ?? Infinity;
    const bIndex = orderMap.get(b.id) ?? Infinity;
    return aIndex - bIndex;
  });
};

/**
 * Helper to safely get timestamp from Date or string
 */
const getTimestamp = (date: Date | string | null | undefined): number => {
  if (!date) return 0;
  if (date instanceof Date) return date.getTime();
  const d = new Date(date);
  return isNaN(d.getTime()) ? 0 : d.getTime();
};

/**
 * The earlier of the local and the fetched creation time (#322): Notion and Todoist stamp their own time on a
 * page created for a moved task, which must not reset the date the task was made. A missing or invalid date loses.
 */
const earlierCreatedAt = (local: Date | string | null | undefined, fetched: Date | string | null | undefined): Task['createdAt'] => {
  const localTime = getTimestamp(local);
  const fetchedTime = getTimestamp(fetched);
  if (localTime === 0) return (fetched ?? null) as Task['createdAt'];
  if (fetchedTime === 0 || localTime <= fetchedTime) return local as Task['createdAt'];
  return fetched as Task['createdAt'];
};

/**
 * Helper to sort tasks based on column configuration
 */
const sortTasks = (
  tasks: Task[],
  sorting: { field: SortField; direction: SortDirection } | undefined,
  manualOrder: string[]
): Task[] => {
  // Default to manual sorting if not specified or explicitly manual
  if (!sorting || sorting.field === 'manual') {
    return sortByTaskIdOrder(manualOrder, tasks);
  }

  return [...tasks].sort((a, b) => {
    let valA: number | string;
    let valB: number | string;

    switch (sorting.field) {
      case 'dateCreated':
        valA = getTimestamp(a.createdAt);
        valB = getTimestamp(b.createdAt);
        break;
      case 'dateCompleted':
        valA = getTimestamp(a.completedAt);
        valB = getTimestamp(b.completedAt);
        break;
      case 'dateUpdated':
        valA = getTimestamp(a.updatedAt);
        valB = getTimestamp(b.updatedAt);
        break;
      case 'priority':
        valA = normalizePriority(a.priority);
        valB = normalizePriority(b.priority);
        break;
      case 'timeBox':
        valA = a.timeBoxSeconds ?? 0;
        valB = b.timeBoxSeconds ?? 0;
        break;
      default:
        return 0;
    }

    if (valA === valB) {
        return 0;
    }

    const comparison = valA < valB ? -1 : 1;
    return sorting.direction === 'asc' ? comparison : -comparison;
  });
};

/** Seconds a Jetzt timer counted after the local midnight (the start of `day`) it ran across, while the user was away from the window (#356). */
export interface AfterMidnightCount {
  taskId: string
  /** Local day (`YYYY-MM-DD`) that midnight starts */
  day: string
  seconds: number
  /**
   * The wall-clock spans (`[from, to]`, epoch ms, never before that midnight) in which those seconds were counted:
   * the same stretch is taken out of the Statistik work sessions when the seconds are removed (D3 h).
   */
  spans: Array<[number, number]>
}

/** Most spans one note keeps (a count that long needs one absence per span); beyond it the nearest two merge. */
const AFTER_MIDNIGHT_MAX_SPANS = 50

/** Local midnight (epoch ms) that starts the day `YYYY-MM-DD`. */
const startOfDayMs = (day: string): number => {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year!, month! - 1, date!).getTime()
}

/** Spans as trusted values: usable entries only, sorted, overlapping or touching ones merged, capped. */
function normalizeSpans(raw: unknown, notBefore: number): Array<[number, number]> {
  if (!Array.isArray(raw)) return []
  const spans: Array<[number, number]> = []
  for (const entry of raw) {
    if (!Array.isArray(entry) || entry.length !== 2) continue
    const [from, to] = entry as [unknown, unknown]
    if (typeof from !== 'number' || typeof to !== 'number' || !Number.isFinite(from) || !Number.isFinite(to)) continue
    const start = Math.max(from, notBefore)
    if (to > start) spans.push([start, to])
  }
  spans.sort((a, b) => a[0] - b[0])
  const merged: Array<[number, number]> = []
  for (const span of spans) {
    const last = merged.at(-1)
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1])
    else merged.push([span[0], span[1]])
  }
  while (merged.length > AFTER_MIDNIGHT_MAX_SPANS) {
    let at = 0
    for (let index = 1; index < merged.length - 1; index++) {
      if (merged[index + 1]![0] - merged[index]![1] < merged[at + 1]![0] - merged[at]![1]) at = index
    }
    merged.splice(at, 2, [merged[at]![0], merged[at + 1]![1]])
  }
  return merged
}

/** A stored `afterMidnight` as a trusted value: anything malformed reads as null (nothing is ever taken off for it). */
export function sanitizeAfterMidnight(raw: unknown): AfterMidnightCount | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { taskId, day, seconds } = raw as { taskId?: unknown; day?: unknown; seconds?: unknown };
  if (typeof taskId !== 'string' || !isValidDayKey(day) || typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null;
  return { taskId, day, seconds, spans: normalizeSpans((raw as { spans?: unknown }).spans, startOfDayMs(day)) };
}

/**
 * Factory function to create task getters by status
 */
const createTasksByStatusGetter = (status: TaskStatus, tasks: Ref<Task[]>) => computed(() => {
  const boardStore = useBoardStore();
  const column = boardStore.columnByTaskStatus(status);
  const order = column?.taskOrder ?? [];
  const sorting = column?.sorting;
  
  // A task that is not planned for today (#353) is in no column; an Offen or a Wartet task can be one (#793)
  const filtered = tasks.value.filter((task: Task) => task.status === status && !isNotPlanned(task));
  return sortTasks(filtered, sorting, order);
});

/** `dropStaleMarkers` for the task snapshots of pending deletes; the input record itself when nothing changed. */
function dropStaleDeleteMarkers<T>(pending: Record<string, T>): Record<string, T> {
  let changed = false;
  const next: Record<string, T> = {};
  for (const [key, entry] of Object.entries(pending)) {
    const task = (entry as { task?: unknown } | null)?.task;
    const [cleaned] = dropStaleMarkers([task]);
    if (cleaned === task) {
      next[key] = entry;
      continue;
    }
    changed = true;
    next[key] = { ...entry, task: cleaned } as T;
  }
  return changed ? next : pending;
}

/**
 * The page a write went out under (#1083): the task's `source` and `externalId` when the push sent it, null for the create
 * of the task's own page. A write that resolves after the task left that page goes to the page's owner (`routeLateWrite`).
 */
export interface WrittenUnder {
  source: SourceId;
  page: string | null;
}

/** A row create's request id and doubt leave a marker: the create resolved (#952, #1058). */
const withoutRowCreate = (marker: PendingSync, rowId: string): PendingSync => {
  const { [rowId]: _request, ...requests } = marker.subtaskRequests ?? {};
  const { [rowId]: _doubt, ...doubts } = marker.subtaskCreatesUncertain ?? {};
  const { subtaskRequests: _requests, subtaskCreatesUncertain: _doubts, ...bare } = marker;
  return {
    ...bare,
    ...(Object.keys(requests).length > 0 ? { subtaskRequests: requests } : {}),
    ...(Object.keys(doubts).length > 0 ? { subtaskCreatesUncertain: doubts } : {}),
  };
};

/**
 * A task (a pending delete's snapshot) after a sub task write went through, the way `noteSubtaskWrite` notes it on a
 * task on the board: a created row takes its page and its create leaves the marker, the record takes the write. A new object.
 */
const withSubtaskWrite = (task: Task, write: SubtaskWrite, result: { externalId?: string; gone?: string }): Task => {
  let { subtasks, pendingSync } = task;
  if (write.kind === 'add' && result.externalId !== undefined) {
    subtasks = subtasks?.map((row) => (row.id === write.row.id ? { ...row, externalId: result.externalId } : row));
    if (pendingSync) pendingSync = withoutRowCreate(pendingSync, write.row.id);
  }
  if (pendingSync?.subtasksHeld !== undefined) {
    pendingSync = {
      ...pendingSync,
      subtasksHeld: result.gone !== undefined ? pendingSync.subtasksHeld.filter((row) => row.externalId !== result.gone) : applySubtaskWrite(pendingSync.subtasksHeld, write, result.externalId),
    };
  }
  return { ...task, ...(subtasks !== undefined ? { subtasks } : {}), ...(pendingSync !== undefined ? { pendingSync } : {}) };
};

/**
 * A move after a sub task write of its origin went through once the task had left (#1083): the record of what the origin
 * holds (`fromSubtasksHeld`) takes it, so the origin removal trashes a page the write made and an undo sends no create
 * twice; a resolved create leaves `fromSubtaskRequests` and `fromSubtaskCreatesUncertain`. A new object.
 */
const withMoveSubtaskWrite = (move: PendingMove, write: SubtaskWrite, result: { externalId?: string; gone?: string }): PendingMove => {
  let next: PendingMove = { ...move };
  if (write.kind === 'add' && result.externalId !== undefined) {
    const { [write.row.id]: _request, ...requests } = move.fromSubtaskRequests ?? {};
    const { [write.row.id]: _doubt, ...doubts } = move.fromSubtaskCreatesUncertain ?? {};
    const { fromSubtaskRequests: _requests, fromSubtaskCreatesUncertain: _doubts, ...bare } = next;
    next = {
      ...bare,
      ...(Object.keys(requests).length > 0 ? { fromSubtaskRequests: requests } : {}),
      ...(Object.keys(doubts).length > 0 ? { fromSubtaskCreatesUncertain: doubts } : {}),
    };
  }
  const held = move.fromSubtasksHeld ?? [];
  next.fromSubtasksHeld = result.gone !== undefined ? held.filter((row) => row.externalId !== result.gone) : applySubtaskWrite(held, write, result.externalId);
  return next;
};

export const useTasksStore = defineStore("tasks", () => {
  // State
  const tasks = ref<Array<Task>>([]);
  const isLoading = ref(false);
  const lastSyncTimestamp = ref<Date | null>(null);
  /**
   * When a Local-only board was last refreshed in this session. Not persisted (`persist.omit` below): a refresh of a
   * board without an integration changes nothing in the data, and a stamp written into the shared data file on every
   * start, return to the window and 5-minute refresh made each open device rewrite the file, so two devices on one
   * file (Syncthing, a network share) kept turning each other's idle refresh into a "changed elsewhere" prompt or a
   * conflict copy (Android spike, phase 3). `lastSyncTimestamp` is then written only when it is empty.
   */
  const localRefreshedAt = ref<Date | null>(null);
  const pendingTimeUpdates = ref<Record<string, PendingTimeUpdate>>({}); // Record instead of Map
  const archivedTaskIds = ref<string[]>([]); // Local-only archive state (UI filter)
  const deletedTaskIds = ref<string[]>([]); // Track deleted task IDs to prevent resurrection on sync
  const customPropertyIndexes = ref<Record<string, CustomPropertyIndex>>({}); // Record instead of Map
  const taskOperationVersions = ref<Record<string, number>>({}); // Track operation versions per task
  const batchOperationInProgress = ref(false); // Flag to prevent updates during batch operations
  /** Carried-over counter per task id (#99). Missing key hydrates to {}; pruned in mergeTasks. */
  const carryOverByTaskId = ref<Record<string, CarryOverEntry>>({});
  /** Deletes whose upstream call has not been committed yet (#99), keyed by task id. */
  const pendingDeletes = ref<Record<string, PendingTaskDelete>>({});
  /**
   * The seconds a Jetzt timer counted after the local midnight it ran across (#356), persisted so a reload keeps
   * it: one entry, for the one task whose timer crossed the last midnight. Written by the timer driver
   * (`beginAfterMidnight` at the crossing, then every checkpoint through `addTrackedSeconds`), read once by the new
   * day's check (`useNewDay().check`: `takeAfterMidnight`, which it turns into the question of the day-recap store). Additive: older data has none (null); read it through
   * `validAfterMidnight`.
   */
  const afterMidnight = ref<AfterMidnightCount | null>(null);
  /**
   * Which device writes the running timer of a task and when it last wrote it (#1343), by task id: the device that put
   * the task into Jetzt, then each of its timer writes. Another device that has the shared data file open only shows
   * the running time until the stamp is `TIMER_HANDOVER_MS` old (`lib/timerWriter`, the timer driver decides). Additive:
   * older data has none ({}), and a task without a valid stamp is written by whichever device runs its timer, as before.
   * Read it through `timerWriterOf`; written only with a timer write, never at hydration.
   */
  const timerWriters = ref<Record<string, TimerWriter>>({});
  /**
   * The stamp of the marker model the stored tasks follow (#793): `MARKER_MODEL` once `notPlanned` counts on a Wartet
   * task too. Data stored before has none: `beforeHydrate` clears it, the stored value comes back if there is one, and
   * `afterHydrate` drops the stale markers of unstamped data once (`dropStaleMarkers`) and sets it. Additive; anything
   * but the current value reads as none.
   */
  const markerModel = ref<number>(MARKER_MODEL);
  const validAfterMidnight = computed(() => sanitizeAfterMidnight(afterMidnight.value));
  /**
   * Transient (never persisted): the local day whose check already took the note (`settleAfterMidnight`). A count that
   * sees that day's midnight only after its check (the crossing write was held; a sleep across midnight is counted by
   * the check's own checkpoint, #1053) starts no note: what the timer counts after
   * the check is the user's own running timer, never asked about (#387 D1 g). Runtime is enough: a page load arms
   * every timer on the current day, so it never sees a crossing into that day.
   */
  let afterMidnightSettledDay: string | null = null;
  /**
   * Transient (never persisted, per Pinia instance) status locks: while a locally-initiated
   * status change (e.g. undoing a completion) is still being written upstream, a concurrent
   * refresh must not overwrite it with stale upstream data. One entry per task, owned by a token:
   * the newest lock wins, and only its owner can release it (an older write finishing later must not
   * drop a newer write's lock).
   */
  const statusLocks = new Map<string, { token: number; status: TaskStatus; completedAt: Date | null }>();
  /**
   * Transient (never persisted) guard of a task restored from the trash (#422, D5): task id -> when. A fetch
   * that started before the restore finished does not contain the task; `mergeTasks` keeps a guarded local
   * task instead of dropping it, and releases the guard once a merge contains it or after `RESTORE_GUARD_MS`.
   */
  const restoreGuard = new Map<string, number>();
  /**
   * Transient (never persisted): when a write of each task was last noted or ended (task id -> epoch ms): a change
   * that needs a push, a push that went through, a push that failed (it may have reached the source all the same).
   * A fetch that began before that may lack a task its source holds (#357): Notion's board query is read before
   * its "not planned" query, so a plan written between the two reads is in neither answer, and a page past the
   * cap is in none before the plan took it out of there. `mergeTasks` keeps such a task (`fetchStartedAt`).
   */
  const writtenAt = new Map<string, number>();
  /**
   * Transient (never persisted): per source, the ids of the tasks the last merge's list lacked and the merge kept
   * all the same (#392). A list says that a task is gone only when it and the one before lack it: a page moved at
   * the source between the two reads of one sync is in neither query's answer, and a failing push stamps
   * `writtenAt` on every tick. Replaced by each merge of the source, forgotten at a reload.
   */
  const lackedByLastMerge = new Map<SourceId, Set<string>>();
  let nextStatusLockToken = 0;
  /**
   * Transient (never persisted) revision of each task's `pendingSync`, bumped by every change that needs a
   * push. A write remembers the revision it started with and clears the marker only if no newer change came
   * in meanwhile, so an edit made during a push is not marked as pushed.
   */
  const pendingSyncRevisions = new Map<string, number>();

  // Getters
  /**
   * Finds a task by ID. This is a function (not a computed returning a function)
   * to ensure proper reactivity tracking when called inside other computeds.
   */
  const task = (id: string): Task | null => {
    return tasks.value.find((el) => el.id === id) ?? null;
  };

  const tasksOpen = createTasksByStatusGetter(TaskStatus.Open, tasks);
  const tasksProgress = createTasksByStatusGetter(TaskStatus.Progress, tasks);
  const tasksWaiting = createTasksByStatusGetter(TaskStatus.Waiting, tasks);
  const tasksDone = createTasksByStatusGetter(TaskStatus.Done, tasks);
  /**
   * The tasks kan-do holds that are not planned for today (#353), in no column. Order (#354): the tasks put back
   * by hand first, newest first (`boardStore.notPlannedOrder`), then the rest in the order they are stored.
   */
  const tasksNotPlanned = computed(() => {
    const held = tasks.value.filter((task: Task) => isNotPlanned(task));
    const rank = new Map(useBoardStore().notPlannedOrder.map((id, index) => [id, index]));
    if (rank.size === 0) return held;
    // Array.prototype.sort is stable: unlisted tasks keep their stored order behind the listed ones
    return [...held].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || 0);
  });

  /** Reactive local start of today: a board left open overnight re-evaluates the day split */
  const { today: todayRef } = useToday();

  /**
   * Tasks marked done today (not archived)
   */
  const tasksDoneToday = computed(() => {
    const boardStore = useBoardStore();
    const column = boardStore.columnByTaskStatus(TaskStatus.Done);
    const order = column?.taskOrder ?? [];
    const sorting = column?.sorting;
    const today = todayRef.value;

    const filtered = tasks.value.filter((task: Task) => {
      if (task.status !== TaskStatus.Done) return false;
      if (archivedTaskIds.value.includes(task.id)) return false;
      
      // If task has completedAt, check if it's today
      if (task.completedAt) {
        return task.completedAt >= today;
      }
      
      // No completedAt: default to "today" for new completions
      return true;
    });
    return sortTasks(filtered, sorting, order);
  });

  /**
   * Tasks marked done before today (not archived)
   */
  const tasksDonePrevious = computed(() => {
    const boardStore = useBoardStore();
    const column = boardStore.columnByTaskStatus(TaskStatus.Done);
    const order = column?.taskOrder ?? [];
    const sorting = column?.sorting;
    const today = todayRef.value;

    const filtered = tasks.value.filter((task: Task) => {
        if (task.status !== TaskStatus.Done) return false;
        if (archivedTaskIds.value.includes(task.id)) return false;
        
        // If task has completedAt, check if it's before today
        if (task.completedAt) {
          return task.completedAt < today;
        }
        
        // No completedAt for done task: assume it's old (previous day)
        return false;
      });
    return sortTasks(filtered, sorting, order);
  });

  /**
   * Count of archivable tasks (done before today)
   */
  const archivableTaskCount = computed(() => {
    return tasksDonePrevious.value.length;
  });

  /**
   * Count of archived tasks
   */
  const archivedTaskCount = computed(() => {
    return archivedTaskIds.value.length;
  });

  const hasPendingTimeUpdates = computed(() => {
    return mapHelpers.size(pendingTimeUpdates.value) > 0;
  });

  /**
   * Whether the source does not hold the task's local state yet (#319): it carries the `pendingSync` marker,
   * or tracked time waits in the time queue. A timer tick queues time without the marker, so a running timer
   * does not freeze the rest of the task against a fetch (see `mergeTasks`).
   */
  const isSyncPending = (taskId: string): boolean =>
    tasks.value.find((el) => el.id === taskId)?.pendingSync !== undefined || mapHelpers.has(pendingTimeUpdates.value, taskId);

  /** Tasks whose local state the source does not hold yet, in board order. */
  const pendingSyncTasks = computed((): Task[] => tasks.value.filter((el) => el.source !== 'local' && isSyncPending(el.id)));
  const hasPendingSync = computed(() => pendingSyncTasks.value.length > 0);

  /**
   * Whether tasks of two or more sources sit on the board (#323): the cards then show their source icon.
   * Derived from the tasks, not from `boardConfig.sources`: a connected source without tasks yet shows nothing.
   * The add sheet's draft card is not in the store, so it never counts.
   */
  const hasMultipleSources = computed((): boolean => {
    const seen = new Set<string>();
    for (const el of tasks.value) {
      if (!isKnownSource(el.source)) continue;
      seen.add(el.source);
      if (seen.size >= 2) return true;
    }
    return false;
  });

  /**
   * Get pending updates that have failed and need attention
   */
  const failedPendingUpdates = computed((): PendingTimeUpdate[] => {
    return mapHelpers.values(pendingTimeUpdates.value)
      .filter(update => update.status === 'failed');
  });

  /**
   * Get count of pending updates by status
   */
  const pendingUpdateStats = computed(() => {
    const stats = { pending: 0, syncing: 0, failed: 0 };
    mapHelpers.forEach(pendingTimeUpdates.value, update => {
      stats[update.status]++;
    });
    return stats;
  });

  // Actions
  function updateTask(taskId: string, updates: Partial<Task>) {
    // Skip updates during batch operations to prevent re-grouping
    if (batchOperationInProgress.value) {
      return;
    }
    
    const task = tasks.value.find((el) => el.id === taskId);

    if (task) {
      const wasInDone = task.status === TaskStatus.Done;
      const statusBefore = task.status;
      Object.assign(task, updates);
      // "Not planned" (#353, #793) stays only between Offen and Wartet: Jetzt always belongs to today, and so does a
      // task that comes back from Erledigt (a marker an older app version left there never hides it).
      // What the source held it as (#357) stays only Open to Open: the write of any other status tells the source the column
      // (a source that plans by date keeps it with the marker: no status write moves the date, `sourceHoldSurvives`)
      if (!markerSurvives(statusBefore, task.status) && task.notPlanned !== undefined) delete task.notPlanned;
      if (!sourceHoldSurvives(task.source, statusBefore, task.status) && task.sourceNotPlanned !== undefined) delete task.sourceNotPlanned;
      // A completion time written by anything but the user's correction (reopening, completing again, an undo)
      // is no longer the corrected one (kd#131)
      if ('completedAt' in updates && !('completedAtCorrected' in updates)) delete task.completedAtCorrected;
      // A change inside a move's undo window (starting or stopping the timer excepted) is not on the origin
      // copy: Undo has to push it there (#322)
      if (heldMoves.has(taskId) && Object.keys(updates).some((key) => key !== 'timerId')) heldChanged.add(taskId);
      
      // Update statistics if task is in Done status and not archived
      const isArchived = archivedTaskIds.value.includes(taskId);
      const isInDone = task.status === TaskStatus.Done;
      
      if (isInDone && wasInDone && !isArchived) {
        // Task properties changed while in Done status (e.g., time spent updated)
        // Update statistics record (use dynamic import to avoid circular dependency)
        import('~/store/taskStatistics').then(({ useTaskStatisticsStore }) => {
          const statisticsStore = useTaskStatisticsStore();
          statisticsStore.updateTaskRecord(task);
        }).catch((error) => {
          console.warn('Failed to update task statistics:', error);
        });
      }
    }
    else {
      console.error(`Task with id ${taskId} not found for update`);
    }
  }

  /**
   * Notes that the task has changes the source does not hold yet: sets its `pendingSync` marker (once, the
   * first change keeps `since`) and returns the revision a write must hand back to `clearPendingSync`.
   * A Local task has no upstream and never gets one (0). `upstreamDone` (whether the source holds the task as
   * completed) is the one record of it (#781) and the marker always carries it from here: a new marker takes the
   * argument, else the local status (a task without a marker is held in its local status: every status change marks
   * it before any write); an older one that lacks it (stored before #344) takes the argument, else "not completed",
   * so its done state is written once more; an existing answer stays, as the source has not changed since.
   */
  function markPendingSync(taskId: string, upstreamDone?: boolean): number {
    const target = tasks.value.find((el) => el.id === taskId);
    if (!target || target.source === 'local') return 0;
    const revision = (pendingSyncRevisions.get(taskId) ?? 0) + 1;
    pendingSyncRevisions.set(taskId, revision);
    const now = Date.now();
    writtenAt.set(taskId, now);
    if (!target.pendingSync) target.pendingSync = { since: now, attempts: 0, lastError: null, upstreamDone: upstreamDone ?? target.status === TaskStatus.Done };
    else if (target.pendingSync.upstreamDone === undefined) target.pendingSync.upstreamDone = upstreamDone ?? false;
    return revision;
  }

  /**
   * A sub task change of the task is about to be made (#940): marks the task pending like any edit and, when the marker
   * holds no record yet, notes the list as the source holds it now (`pendingSync.subtasksHeld`: the rows that have an
   * `externalId`; a task without a marker is held as it is locally). Call it before the list changes. A Local task has
   * no upstream: nothing happens (0).
   */
  function holdSubtasks(taskId: string): number {
    const revision = markPendingSync(taskId);
    const target = tasks.value.find((el) => el.id === taskId);
    if (target?.pendingSync && target.pendingSync.subtasksHeld === undefined) {
      target.pendingSync.subtasksHeld = (target.subtasks ?? []).filter((row) => row.externalId !== undefined).map(copySubtask);
    }
    return revision;
  }

  /**
   * The request id of the create of sub task row `rowId` of a task (#952): the one stored on the task's marker
   * (`pendingSync.subtaskRequests`) while an earlier attempt of the create has not resolved, else a new one, stored before
   * the create goes out, so a retry after a lost answer (also after a restart) sends the same id, which the source runs
   * once (Todoist: the Sync command's `uuid`, #1028). A source that takes no request id reads the row's doubt instead,
   * which is noted before the create goes out as well (`beginSubtaskCreate`, #1084). A task without a marker
   * gets a new id that is not stored (a push always runs under a marker; nothing to keep otherwise).
   */
  function subtaskRequestId(taskId: string, rowId: string): string {
    const marker = tasks.value.find((el) => el.id === taskId)?.pendingSync;
    const stored = marker?.subtaskRequests?.[rowId];
    if (stored !== undefined) return stored;
    const requestId = generateSubtaskId();
    if (marker) marker.subtaskRequests = { ...marker.subtaskRequests, [rowId]: requestId };
    return requestId;
  }

  /**
   * The create of sub task row `rowId` resolved (#952) or the source refused it without creating anything (#1028): its
   * stored request id goes (`pendingSync.subtaskRequests`), so the next create of that row is a new attempt. Nothing
   * happens for a row without one, a task without a marker or an unknown task. Not a change of the task: the revision stays.
   */
  function dropSubtaskRequest(taskId: string, rowId: string): void {
    const marker = tasks.value.find((el) => el.id === taskId)?.pendingSync;
    const requests = marker?.subtaskRequests;
    if (!marker || !requests || !(rowId in requests)) return;
    const { [rowId]: _resolved, ...rest } = requests;
    if (Object.keys(rest).length > 0) marker.subtaskRequests = rest;
    else delete marker.subtaskRequests;
  }

  /**
   * A create of sub task row `rowId` ended with an unknown outcome (#1058): the source may hold the item. The task's
   * marker notes it (`pendingSync.subtaskCreatesUncertain`): the first attempt's time stays, `at` and `title` take the
   * last one's, as `markCreateUncertain` does for a task. The next create of the row looks the item up first. Nothing
   * happens for a task without a marker or an unknown task.
   */
  function markSubtaskCreateUncertain(taskId: string, rowId: string, attemptedAt: number, title: string, under?: WrittenUnder): void {
    const doubtOf = (held: CreateUncertain | undefined): CreateUncertain =>
      ({ since: Math.min(attemptedAt, held?.since ?? attemptedAt), at: Math.max(attemptedAt, held?.at ?? held?.since ?? attemptedAt), title });
    // The task left the page while the create was on its way (#1083): the doubt goes where that page's removal reads it
    if (under && routeLateWrite(taskId, under, {
      move: (move) => ({ ...move, fromSubtaskCreatesUncertain: { ...move.fromSubtaskCreatesUncertain, [rowId]: doubtOf(move.fromSubtaskCreatesUncertain?.[rowId]) } }),
      task: (task) => (task.pendingSync
        ? { ...task, pendingSync: { ...task.pendingSync, subtaskCreatesUncertain: { ...task.pendingSync.subtaskCreatesUncertain, [rowId]: doubtOf(task.pendingSync.subtaskCreatesUncertain?.[rowId]) } } }
        : task),
    })) return;
    const marker = tasks.value.find((el) => el.id === taskId)?.pendingSync;
    if (!marker) return;
    marker.subtaskCreatesUncertain = { ...marker.subtaskCreatesUncertain, [rowId]: doubtOf(marker.subtaskCreatesUncertain?.[rowId]) };
  }

  /**
   * A create of sub task row `rowId` is about to go out (#1084): its doubt is noted on the task's marker first
   * (`markSubtaskCreateUncertain`, the attempt's time and the title sent), so an app that closes or reloads before the
   * answer leaves the record a restart reads as "the item may exist" and the next create looks it up instead of making a
   * second one. The create's answer ends it: a resolved create drops it (`noteSubtaskWrite`), an unknown outcome keeps it,
   * an answer that says nothing was made puts back what was there before (`takeBackSubtaskCreate`).
   * @returns the doubt the row held before (an earlier attempt's, to look the item up with), undefined when it held none;
   *   also undefined, and nothing noted, for a task without a marker or an unknown task
   */
  function beginSubtaskCreate(taskId: string, rowId: string, attemptedAt: number, title: string): CreateUncertain | undefined {
    const marker = tasks.value.find((el) => el.id === taskId)?.pendingSync;
    if (!marker) return undefined;
    const previous = marker.subtaskCreatesUncertain?.[rowId];
    markSubtaskCreateUncertain(taskId, rowId, attemptedAt, title);
    return previous === undefined ? undefined : { ...previous };
  }

  /**
   * A create of sub task row `rowId` ended with an answer that says nothing was made (#1084: a refusal, a known failure,
   * a lookup that failed or waits, so no create was sent): the doubt `beginSubtaskCreate` noted goes, and the doubt the
   * row held before (`previous`, an earlier attempt's) is back exactly as it was. `under`: the page the create went out
   * under; a task that left it meanwhile has the doubt on its move or its pending delete (`routeLateWrite`, #1083), which
   * takes the same step. Not a change of the task: the revision stays.
   */
  function takeBackSubtaskCreate(taskId: string, rowId: string, previous: CreateUncertain | undefined, under?: WrittenUnder): void {
    const putBack = (doubts: Record<string, CreateUncertain> | undefined): Record<string, CreateUncertain> | undefined => {
      const { [rowId]: _ahead, ...rest } = doubts ?? {};
      const next = previous === undefined ? rest : { ...rest, [rowId]: { ...previous } };
      return Object.keys(next).length > 0 ? next : undefined;
    };
    if (under && routeLateWrite(taskId, under, {
      move: ({ fromSubtaskCreatesUncertain: doubts, ...move }) => {
        const next = putBack(doubts);
        return next === undefined ? move : { ...move, fromSubtaskCreatesUncertain: next };
      },
      task: (task) => {
        if (!task.pendingSync) return task;
        const { subtaskCreatesUncertain: doubts, ...marker } = task.pendingSync;
        const next = putBack(doubts);
        return { ...task, pendingSync: next === undefined ? marker : { ...marker, subtaskCreatesUncertain: next } };
      },
    })) return;
    const marker = tasks.value.find((el) => el.id === taskId)?.pendingSync;
    if (!marker) return;
    const next = putBack(marker.subtaskCreatesUncertain);
    if (next === undefined) delete marker.subtaskCreatesUncertain;
    else marker.subtaskCreatesUncertain = next;
  }

  /**
   * Where the outcome of a write that went out for a task lands when the task left the page it was made under while the
   * write was on its way (#1083): the move (`pendingMove`, its `from*` record: the origin removal reads it, an undo puts
   * it back) or the pending delete (its snapshot, as the task would have taken it: the delete removes what it holds, an
   * undo or a restore brings it back), of the task or of its pending delete. `under.page` is the page of the task the write
   * was made under, null for the create of the task's own page. False when the task is still on that page (the caller
   * notes it as usual) or nothing owns the page any more. `blocks`: a page the write made; a fetch makes no card of it
   * while a pending delete holds it (it joins `deletedTaskIds`, which every path that takes the task back clears through
   * `subtaskPagesOf`).
   */
  function routeLateWrite(
    taskId: string,
    under: WrittenUnder,
    apply: { move?: (move: PendingMove) => PendingMove; task?: (task: Task) => Task; blocks?: string },
  ): boolean {
    const onPage = (task: Pick<Task, 'source' | 'externalId'>): boolean => task.source === under.source && task.externalId === under.page;
    const fromPage = (move: PendingMove | undefined): move is PendingMove => move !== undefined && move.fromSource === under.source && move.fromExternalId === under.page;
    const live = tasks.value.find((el) => el.id === taskId);
    if (live) {
      if (onPage(live)) return false;
      if (!fromPage(live.pendingMove) || !apply.move) return false;
      live.pendingMove = apply.move(live.pendingMove);
      return true;
    }
    const pending = mapHelpers.get(pendingDeletes.value, taskId);
    if (!pending) return false;
    let task: Task;
    if (onPage(pending.task) && apply.task) task = apply.task(pending.task);
    else if (fromPage(pending.task.pendingMove) && apply.move) task = { ...pending.task, pendingMove: apply.move(pending.task.pendingMove) };
    else return false;
    mapHelpers.set(pendingDeletes.value, taskId, { ...pending, task });
    // The trash entry of a delete whose window closed restores this snapshot
    useTrashStore().replaceTask(taskId, task);
    if (apply.blocks !== undefined && !deletedTaskIds.value.includes(apply.blocks)) deletedTaskIds.value.push(apply.blocks);
    return true;
  }

  /** The create of sub task row `rowId` resolved (#1058): its doubt goes. Nothing happens for a row without one. */
  function dropSubtaskCreateUncertain(taskId: string, rowId: string): void {
    const marker = tasks.value.find((el) => el.id === taskId)?.pendingSync;
    const doubts = marker?.subtaskCreatesUncertain;
    if (!marker || !doubts || !(rowId in doubts)) return;
    const { [rowId]: _resolved, ...rest } = doubts;
    if (Object.keys(rest).length > 0) marker.subtaskCreatesUncertain = rest;
    else delete marker.subtaskCreatesUncertain;
  }

  /**
   * The rows whose create has not resolved (a request id or a doubt on the marker) but which the task's list no longer
   * has (#1065): the user deleted them while the create was on its way or in doubt, so the source may hold an item for
   * each. In the order of their entries, each with what the marker holds of its create.
   */
  function unsettledSubtaskCreates(taskId: string): Array<{ rowId: string; requestId?: string; createUncertain?: CreateUncertain }> {
    const target = tasks.value.find((el) => el.id === taskId);
    const marker = target?.pendingSync;
    if (!target || !marker) return [];
    const listed = new Set((target.subtasks ?? []).map((row) => row.id));
    const rowIds = [...new Set([...Object.keys(marker.subtaskRequests ?? {}), ...Object.keys(marker.subtaskCreatesUncertain ?? {})])];
    return rowIds.filter((rowId) => !listed.has(rowId)).map((rowId) => {
      const requestId = marker.subtaskRequests?.[rowId];
      const doubt = marker.subtaskCreatesUncertain?.[rowId];
      return { rowId, ...(requestId === undefined ? {} : { requestId }), ...(doubt === undefined ? {} : { createUncertain: { ...doubt } }) };
    });
  }

  /**
   * The create of a deleted row is settled at the source (#1065, `unsettledSubtaskCreates`): its request id and its doubt
   * go. Not a change of the task: the revision stays.
   */
  function settleSubtaskCreate(taskId: string, rowId: string): void {
    dropSubtaskRequest(taskId, rowId);
    dropSubtaskCreateUncertain(taskId, rowId);
  }

  /**
   * A sub task write went through (#940): the marker's record of what the source holds takes it
   * (`applySubtaskWrite`), and a created row takes the id the source gave it (`externalId`). A row the user deleted
   * while its create was on its way is held by the source all the same, so the record keeps it and the next push
   * removes it. `gone`: the source no longer holds the row a write was for (404), so it leaves the record and the next
   * push creates it again when the list still has it. A create that resolved drops its request id
   * (`pendingSync.subtaskRequests`, #952) and its doubt (`subtaskCreatesUncertain`, #1058): the next create of that row is
   * a new attempt. Not a change of the task: the revision stays. `under`: the page the write went out under; a task that
   * left it meanwhile (moved, deleted) does not take the write, its owner does (`routeLateWrite`, #1083).
   */
  function noteSubtaskWrite(taskId: string, write: SubtaskWrite, result: { externalId?: string; gone?: string } = {}, under?: WrittenUnder): void {
    // The task left the page the write was made under while it was on its way (#1083): its owner now takes it
    if (under && routeLateWrite(taskId, under, {
      move: (move) => withMoveSubtaskWrite(move, write, result),
      task: (task) => withSubtaskWrite(task, write, result),
      blocks: write.kind === 'add' ? result.externalId : undefined,
    })) return;
    const target = tasks.value.find((el) => el.id === taskId);
    if (!target) return;
    if (write.kind === 'add' && result.externalId !== undefined) {
      const row = target.subtasks?.find((entry) => entry.id === write.row.id);
      if (row) row.externalId = result.externalId;
      dropSubtaskRequest(taskId, write.row.id);
      dropSubtaskCreateUncertain(taskId, write.row.id);
    }
    const marker = target.pendingSync;
    if (!marker || marker.subtasksHeld === undefined) return;
    marker.subtasksHeld = result.gone !== undefined
      ? marker.subtasksHeld.filter((row) => row.externalId !== result.gone)
      : applySubtaskWrite(marker.subtasksHeld, write, result.externalId);
  }

  /**
   * A status write of the task went through (#940): the marker notes that the source now holds it as completed or not
   * (`upstreamDone`), so a later failure of the same push (a sub task write) never makes the retry send the status again
   * (a recurring task would skip an occurrence). `subtasksClosed`: the source held every child closed when it reopened
   * the task (Todoist closes them with the task), so the record of what it holds says so for each row it has; the push
   * then reopens the rows that are open in kan-do. A task without a marker is left alone.
   */
  function noteStatusWritten(taskId: string, upstreamDone: boolean, options: { subtasksClosed?: boolean } = {}): void {
    const target = tasks.value.find((el) => el.id === taskId);
    const marker = target?.pendingSync;
    if (!target || !marker) return;
    marker.upstreamDone = upstreamDone;
    if (!options.subtasksClosed) return;
    const held = marker.subtasksHeld ?? (target.subtasks ?? []).filter((row) => row.externalId !== undefined).map(copySubtask);
    if (held.length > 0 || marker.subtasksHeld !== undefined) marker.subtasksHeld = held.map((row) => ({ ...row, done: true }));
  }

  /**
   * The user planned a task of a source that plans by date and its date has to become today (#553): marks it pending like
   * any edit and sets `pendingSync.dateWrite` to the local day the plan is made for (`day`, `YYYY-MM-DD`), the only thing
   * that makes the adapter write a date, and only on that day. Returns the revision of `markPendingSync`.
   */
  function markDateWrite(taskId: string, day: string): number {
    const revision = markPendingSync(taskId);
    const target = tasks.value.find((el) => el.id === taskId);
    if (target?.pendingSync) target.pendingSync.dateWrite = day;
    return revision;
  }

  /** A put-back before the date was written: nothing is to be written any more (#553). */
  function dropDateWrite(taskId: string): void {
    const marker = tasks.value.find((el) => el.id === taskId)?.pendingSync;
    if (marker?.dateWrite !== undefined) delete marker.dateWrite;
  }

  /**
   * The clears a push of the task has to write (#780), noted on its existing marker (`pendingSync.clears`): `add` the
   * fields the user emptied, `drop` the ones set again or written. Never makes a marker (the push sets it first) and
   * bumps no revision; an emptied list is removed.
   */
  function noteClears(taskId: string, change: { add?: readonly PendingClear[]; drop?: readonly PendingClear[] }): void {
    // Inside a move's undo window the marker is the target's: the clears wait for Undo (`restoreMoveOrigin`)
    if (heldMoves.has(taskId)) {
      const held = mergeClears(heldClears.get(taskId), change);
      if (held) heldClears.set(taskId, held);
      else heldClears.delete(taskId);
      return;
    }
    const marker = tasks.value.find((el) => el.id === taskId)?.pendingSync;
    if (!marker) return;
    const next = mergeClears(marker.clears, change);
    if (next) marker.clears = next;
    else if (marker.clears !== undefined) delete marker.clears;
  }

  /** `clears` with `change.drop` taken out and `change.add` put in; undefined when none is left. */
  function mergeClears(clears: readonly PendingClear[] | undefined, change: { add?: readonly PendingClear[]; drop?: readonly PendingClear[] }): PendingClear[] | undefined {
    const next = (clears ?? []).filter((field) => !change.drop?.includes(field));
    for (const field of change.add ?? []) if (!next.includes(field)) next.push(field);
    return next.length > 0 ? next : undefined;
  }

  /** The revision a push of the task starts from (0 for a marker restored from storage, or none). */
  function pendingSyncRevision(taskId: string): number {
    return pendingSyncRevisions.get(taskId) ?? 0;
  }

  /**
   * A push of the task went through: drops the marker and the queued time update (the push carried the time
   * too). A `pendingMove` stays: the origin copy of a move is removed by `clearPendingMove`, not by a push. With the `revision` of the write it started, a change made since keeps the marker; it then records what the
   * push left the source holding (`upstreamDone`), so the next push does not reopen a task that is open.
   * @returns whether the marker was cleared
   */
  function clearPendingSync(taskId: string, revision?: number, upstreamDone?: boolean): boolean {
    if (revision !== undefined && pendingSyncRevision(taskId) !== revision) {
      const kept = tasks.value.find((el) => el.id === taskId);
      if (kept?.pendingSync && upstreamDone !== undefined) kept.pendingSync.upstreamDone = upstreamDone;
      if (kept) writtenAt.set(taskId, Date.now());
      return false;
    }
    const target = tasks.value.find((el) => el.id === taskId);
    if (target) {
      delete target.pendingSync;
      writtenAt.set(taskId, Date.now());
    }
    pendingSyncRevisions.delete(taskId);
    mapHelpers.delete(pendingTimeUpdates.value, taskId);
    return true;
  }

  /**
   * A create of the task ended with an unknown outcome (#528: the page may exist): the marker says since when (the
   * earliest attempt stays), until when the last attempt may still land (`at`, the latest stays) and under which
   * title (the last one sent), so the next create looks for the page first and waits for a late one. A task that
   * already has an `externalId` has none.
   */
  function markCreateUncertain(taskId: string, attemptedAt: number, title: string, source?: SourceId): void {
    const doubtOf = (held: CreateUncertain | undefined): CreateUncertain =>
      ({ since: Math.min(attemptedAt, held?.since ?? attemptedAt), at: Math.max(attemptedAt, held?.at ?? held?.since ?? attemptedAt), title });
    // The task moved away or was deleted while its create was on its way (#1083): the doubt goes where that page's
    // removal looks for it (`fromCreateUncertain`, the pending delete's marker), as if it had been there at the move
    if (source !== undefined && routeLateWrite(taskId, { source, page: null }, {
      move: (move) => ({ ...move, fromCreateUncertain: doubtOf(move.fromCreateUncertain) }),
      task: (task) => (task.pendingSync ? { ...task, pendingSync: { ...task.pendingSync, createUncertain: doubtOf(task.pendingSync.createUncertain) } } : task),
    })) return;
    const target = tasks.value.find((el) => el.id === taskId);
    if (!target?.pendingSync || target.externalId !== null) return;
    const held = target.pendingSync.createUncertain;
    target.pendingSync = {
      ...target.pendingSync,
      createUncertain: { since: Math.min(attemptedAt, held?.since ?? attemptedAt), at: Math.max(attemptedAt, held?.at ?? held?.since ?? attemptedAt), title },
    };
  }

  /**
   * A create of the task's own page is about to go out (#1091): its doubt is noted on the marker first
   * (`markCreateUncertain`, the attempt's time and the title sent), so an app that closes or reloads before the answer
   * leaves the record a restart reads as "the page may exist", and the next create looks it up instead of making a
   * second page. The answer ends it: a create that answered drops it (`completeCreate`, `completeMoveCreate`), an unknown
   * outcome keeps it, an answer that says nothing was made puts back what was there before (`takeBackCreate`). The same
   * rule as a sub task create (`beginSubtaskCreate`, #1084).
   * @returns `previous`: the doubt the task held before (an earlier attempt's, to look the page up with), absent when it
   *   held none; null, and nothing noted, for a task without a marker, with a page or unknown
   */
  function beginCreate(taskId: string, attemptedAt: number, title: string): { previous?: CreateUncertain } | null {
    const target = tasks.value.find((el) => el.id === taskId);
    if (!target?.pendingSync || target.externalId !== null) return null;
    const previous = target.pendingSync.createUncertain;
    markCreateUncertain(taskId, attemptedAt, title);
    return previous === undefined ? {} : { previous: { ...previous } };
  }

  /**
   * A create of the task's own page ended with an answer that says nothing was made (#1091: a refusal, a known failure, a
   * lookup that failed or waits, so no create was sent): the doubt `beginCreate` noted goes, and the doubt the task held
   * before (`previous`) is back exactly as it was. `source`: the source the create went to; a task that moved away or was
   * deleted meanwhile has the doubt on its move (`fromCreateUncertain`) or its pending delete (`routeLateWrite`, #1083),
   * which takes the same step. Not a change of the task: the revision stays.
   */
  function takeBackCreate(taskId: string, previous: CreateUncertain | undefined, source: SourceId): void {
    const putBack = <T extends { createUncertain?: CreateUncertain }>(marker: T): T => {
      const { createUncertain: _ahead, ...rest } = marker;
      return (previous === undefined ? rest : { ...rest, createUncertain: { ...previous } }) as T;
    };
    if (routeLateWrite(taskId, { source, page: null }, {
      move: ({ fromCreateUncertain: _ahead, ...move }) => (previous === undefined ? move : { ...move, fromCreateUncertain: { ...previous } }),
      task: (task) => (task.pendingSync ? { ...task, pendingSync: putBack(task.pendingSync) } : task),
    })) return;
    const target = tasks.value.find((el) => el.id === taskId);
    if (!target?.pendingSync || target.externalId !== null) return;
    target.pendingSync = putBack(target.pendingSync);
  }

  /** The create of the task's own page answered (#1091): the doubt `beginCreate` noted goes from its marker. */
  function dropCreateUncertain(task: Task): void {
    if (!task.pendingSync?.createUncertain) return;
    const { createUncertain: _resolved, ...rest } = task.pendingSync;
    task.pendingSync = rest;
  }

  /**
   * The pages of `source` that belong to something already: a card, a delete still to reach the source (its undo
   * window or the queue), a move's origin page, a page the user deleted. A lookup for the page of a create in doubt
   * must never adopt one of them (#528). `exceptCards`: cards whose pages do not count (the stray cards
   * `adoptStrayCards` hands over, #1086); a page another holder has stays claimed.
   */
  function claimedPages(source: SourceId, exceptCards?: ReadonlySet<string>): Set<string> {
    const claimed = new Set<string>();
    const add = (id: string | null | undefined) => { if (id != null) claimed.add(id); };
    for (const held of tasks.value) {
      if (exceptCards?.has(held.id)) continue;
      if (held.source === source) add(held.externalId);
      if (held.pendingMove?.fromSource === source) add(held.pendingMove.fromExternalId);
    }
    for (const pending of Object.values(pendingDeletes.value)) {
      if (pending.task.source === source) add(pending.task.externalId);
      if (pending.task.pendingMove?.fromSource === source) add(pending.task.pendingMove.fromExternalId);
    }
    for (const id of deletedTaskIds.value) add(id);
    return claimed;
  }

  /**
   * Whether a card of `source` holds `externalId` (#578). A removal of that page is not the user's to send: the card is
   * a live task of its own (the waiting task of a write that stored the page a fetch had made a stray card of, #555),
   * and archiving the page would leave it on an archived page. No card is excluded: the card a removal belongs to is
   * already off the board (a delete) or in another source (a move), and a task the add form made can carry the
   * very id of the stray card whose delete is pending (a Notion task's id is its page id).
   */
  function holdsPage(source: SourceId, externalId: string): boolean {
    return source !== 'local' && tasks.value.some((el) => el.source === source && el.externalId === externalId);
  }

  /**
   * A removal of the page was skipped because a live card holds it (#578): the page leaves `deletedTaskIds` (the
   * stray card's delete put it there), or a fetch would skip the page and the card that holds it would never be
   * updated again. The ids of the removed card stay, only the page's own id goes.
   */
  function forgetDeletedPage(externalId: string): void {
    const index = deletedTaskIds.value.indexOf(externalId);
    if (index > -1) deletedTaskIds.value.splice(index, 1);
  }

  /**
   * Pages about to go to the source's trash with a page that holds them (#1080: a move origin's sub-item pages, whose
   * parent relation reads empty once the origin page is in Notion's trash): no fetch makes a card of them from here.
   */
  function blockDeletedPages(externalIds: readonly string[]): void {
    for (const id of externalIds) if (!deletedTaskIds.value.includes(id)) deletedTaskIds.value.push(id);
  }

  /**
   * A fetch that returns the page a create in doubt made must not add it as a card of its own (#528): the task that
   * waits for it would create a second page at the next push. Hands each such page (same title, created since the
   * doubt, held by nothing else, the oldest first) to the oldest waiting task: it takes the page's id, drops the
   * doubt and keeps its marker, so the next push writes its current state onto the page. A task whose push is under
   * way is left alone (its create is in flight).
   * The same goes for a task the user deleted or moved away while its create was in doubt (#538): a pending delete
   * takes the page as its `externalId` (the commit then archives it, and the page stays out of the board through
   * `deletedTaskIds`), a move takes it as `fromExternalId` (the origin removal archives it).
   * And for a trash entry whose restore create was in doubt (#545, `TrashEntry.createUncertain`): the entry takes the page
   * as its `externalId` and a queued delete archives it, so no card appears and the next restore un-archives it instead of
   * creating a second page. An entry whose restore is under way (`pushing`) is left alone, and so is a task, move or
   * pending delete whose create of its page in `source` is under way (its doubt is noted before the request, #1091;
   * `pushing(taskId, source)`: a predicate that ignores the source answers for any write of the task).
   * `strayCards`: the board cards `fetched` are (`adoptStrayCards`, #1086); their own pages do not count as claimed.
   * @returns the pages handed to a waiter
   */
  function adoptLandedPages(source: SourceId, fetched: readonly Task[], pushing?: (taskId: string, createIn?: SourceId) => boolean, strayCards?: ReadonlySet<string>): string[] {
    if (source === 'local') return [];
    interface Waiter { doubt: CreateUncertain; take: (id: string) => void; /** the task whose doubt it is; set when the page is archived after it is taken (a delete, a move origin) */ archivedFor?: string }
    const waiters: Waiter[] = [];
    for (const el of tasks.value) {
      const doubt = el.pendingSync?.createUncertain;
      if (el.source === source && el.externalId === null && doubt !== undefined && pushing?.(el.id) !== true) {
        waiters.push({
          doubt,
          take: (id) => {
            const { createUncertain: _doubt, ...rest } = el.pendingSync!;
            el.externalId = id;
            el.pendingSync = rest;
          },
        });
      }
      const move = el.pendingMove;
      // A move made while the origin's create is on its way carries that create's doubt from before the request (#1091):
      // its own answer stores the page (`completeCreate`), a fetch meanwhile hands it none (#1094 review). Only a create of
      // the origin's page counts: the move's target create in another source leaves a lost origin answer to this fetch
      if (move?.fromSource === source && move.fromExternalId === null && move.fromCreateUncertain !== undefined && pushing?.(el.id, source) !== true) {
        waiters.push({
          doubt: move.fromCreateUncertain,
          archivedFor: el.id,
          take: (id) => {
            const { fromCreateUncertain: _doubt, ...rest } = move;
            el.pendingMove = { ...rest, fromExternalId: id };
          },
        });
      }
    }
    for (const pending of Object.values(pendingDeletes.value)) {
      // The same for a task deleted while the create of its page in this source is on its way (#1094 review)
      if (pushing?.(pending.taskId, source) === true) continue;
      const doubt = pending.task.pendingSync?.createUncertain;
      if (pending.task.source === source && pending.task.externalId === null && doubt !== undefined) {
        waiters.push({
          doubt,
          archivedFor: pending.taskId,
          take: (id) => {
            const current = mapHelpers.get(pendingDeletes.value, pending.taskId) ?? pending;
            const { createUncertain: _doubt, ...rest } = current.task.pendingSync!;
            mapHelpers.set(pendingDeletes.value, pending.taskId, { ...current, task: { ...current.task, externalId: id, pendingSync: rest } });
            // A fetch must not add the page as a card while the delete is on its way
            if (!deletedTaskIds.value.includes(id)) deletedTaskIds.value.push(id);
          },
        });
      }
      const move = pending.task.pendingMove;
      if (move?.fromSource === source && move.fromExternalId === null && move.fromCreateUncertain !== undefined) {
        waiters.push({
          doubt: move.fromCreateUncertain,
          archivedFor: pending.taskId,
          take: (id) => {
            const { fromCreateUncertain: _doubt, ...rest } = move;
            const current = mapHelpers.get(pendingDeletes.value, pending.taskId) ?? pending;
            mapHelpers.set(pendingDeletes.value, pending.taskId, { ...current, task: { ...current.task, pendingMove: { ...rest, fromExternalId: id } } });
            if (!deletedTaskIds.value.includes(id)) deletedTaskIds.value.push(id);
          },
        });
      }
    }
    // A trash entry whose restore create is in doubt (#545): it takes the page and a queued delete archives it, so the
    // page stays out of the board and the next restore finds it instead of creating a second one. A restore under way
    // is left alone (its own create is in flight), as is an entry that has a delete queued already
    const trash = useTrashStore();
    for (const entry of trash.entries) {
      const doubt = entry.createUncertain;
      if (doubt === undefined || entry.task.source !== source || pushing?.(entry.taskId) === true || mapHelpers.has(pendingDeletes.value, entry.taskId)) continue;
      waiters.push({
        doubt,
        archivedFor: entry.taskId,
        take: (id) => {
          const taken = trash.takeLandedPage(entry.taskId, id);
          if (!taken) return;
          // The snapshot's old marker and move belong to the deleted task's earlier life: a restore that cancels this
          // delete copies them back, and the commit would run the old move's origin removal again (the same strip as
          // a restore that does not cancel, `restoreTask`)
          // `taken.task` holds none of the old page's rows any more (#1092, `withoutRowPages`): its record of them goes along
          const { pendingSync: held, pendingMove: _move, ...rest } = taken.task;
          const bare: Task = held && (rest.subtasks?.length ?? 0) > 0 ? { ...rest, pendingSync: { since: held.since, attempts: 0, lastError: null, subtasksHeld: [] } } : rest;
          mapHelpers.set(pendingDeletes.value, taken.taskId, {
            taskId: taken.taskId, task: bare, carryOver: taken.carryOver, state: 'queued', requestedAt: Date.now(), fromStatus: taken.fromStatus,
          });
          if (!deletedTaskIds.value.includes(id)) deletedTaskIds.value.push(id);
        },
      });
    }
    if (waiters.length === 0) return [];
    waiters.sort((x, y) => x.doubt.since - y.doubt.since);
    const claimed = claimedPages(source, strayCards);
    const taken: string[] = [];
    const free = fetched
      .map((page) => ({ page, id: page.externalId ?? page.id, createdAtMs: page.createdAt ? new Date(page.createdAt).getTime() : null }))
      .filter((entry) => !claimed.has(entry.id))
      .sort((x, y) => (x.createdAtMs ?? 0) - (y.createdAtMs ?? 0));
    for (const waiter of waiters) {
      // A page that is archived once taken needs the evidence of #528's lookup AND no other doubt of the title: with
      // a rival it could be the rival's page, so it stays out of this waiter's hands (#535 review, D2)
      if (waiter.archivedFor !== undefined && hasCompetingDoubt(source, waiter.doubt.title, waiter.archivedFor)) continue;
      const hit = free.findIndex((entry) => isLandedCandidate({ title: entry.page.title, createdAtMs: entry.createdAtMs }, waiter.doubt));
      if (hit < 0) continue;
      const page = free.splice(hit, 1)[0]!.id;
      waiter.take(page);
      taken.push(page);
    }
    return taken;
  }

  /**
   * A create of a page of `source` ended with an unknown outcome after a fetch made cards meanwhile (#1086): `cardIds`
   * are the cards that came onto the board while it was on its way. One of them can be the page the create made (it
   * landed, the fetch read it before the answer, and the answer was lost), and the lookup of the next push would never
   * adopt it (a card holds it, `claimedPages`). So such a card that holds nothing of its own (no marker, no queued time,
   * no move: the cards `dropLandedDuplicates` drops) is offered to the creates in doubt the way a fetched page is
   * (`adoptLandedPages`: same title, created since the doubt, the oldest doubt first; a task, a move, a pending delete or a
   * trash entry takes it), and a card whose page was taken goes. `pushing`: writes under way, left alone as in a fetch.
   * @returns the ids of the dropped cards (the caller removes their statistics records)
   */
  function adoptStrayCards(source: SourceId, cardIds: readonly string[], pushing?: (taskId: string, createIn?: SourceId) => boolean): string[] {
    if (source === 'local') return [];
    const strays = tasks.value.filter((el) => (
      cardIds.includes(el.id) && el.source === source && el.externalId != null && !isSyncPending(el.id) && el.pendingMove === undefined
    ));
    if (strays.length === 0) return [];
    const taken = adoptLandedPages(source, strays.map((el) => ({ ...el })), pushing, new Set(strays.map((el) => el.id)));
    return taken.flatMap((page) => dropLandedDuplicates(source, page));
  }

  /**
   * Whether another task of `source` holds a create in doubt under `title` (#538): a card, a pending delete, a move
   * origin, a trash entry's restore. The page a lookup finds (or a fetch hands over) for such a title could be theirs,
   * so a delete or move of one of them must not archive it.
   */
  function hasCompetingDoubt(source: SourceId, title: string, exceptTaskId: string): boolean {
    const holds = (task: Task): boolean =>
      (task.source === source && task.externalId === null && task.pendingSync?.createUncertain?.title === title)
      || (task.pendingMove?.fromSource === source && task.pendingMove.fromCreateUncertain?.title === title);
    return tasks.value.some((el) => el.id !== exceptTaskId && holds(el))
      || Object.values(pendingDeletes.value).some((pending) => pending.taskId !== exceptTaskId && holds(pending.task))
      || useTrashStore().entries.some((item) => item.taskId !== exceptTaskId && item.task.source === source && item.createUncertain?.title === title);
  }

  /** A push of the task failed: counts the attempt and keeps the reason on the marker. */
  function recordPendingSyncFailure(taskId: string, errorMessage: string): void {
    const target = tasks.value.find((el) => el.id === taskId);
    if (!target?.pendingSync) return;
    writtenAt.set(taskId, Date.now());
    target.pendingSync = { ...target.pendingSync, attempts: target.pendingSync.attempts + 1, lastError: errorMessage };
  }

  /**
   * The source created a task that was made while it was unreachable: the task keeps its `id` and takes the
   * `externalId` the source gave it, then counts as pushed (unless it changed again meanwhile). `keepMarker`: the push
   * has more to send after the create (the checklist, #1072) and clears the marker itself once that went through.
   * `source`: the source the create went to; a task that moved away or was deleted meanwhile does not take the page,
   * its move or its pending delete does (`routeLateWrite`, #1083), and its removal trashes it.
   * @returns the ids of the cards a fetch made of that page meanwhile and that were dropped (#555)
   */
  function completeCreate(taskId: string, created: Pick<Task, 'externalId'>, revision?: number, options: { keepMarker?: boolean; source?: SourceId } = {}): string[] {
    // The task moved away or was deleted while its create was on its way (#1083): the page is the move's origin page or
    // the pending delete's page now, and its removal trashes it (a fetch makes no card of it meanwhile)
    const page = created.externalId;
    if (options.source !== undefined && page && routeLateWrite(taskId, { source: options.source, page: null }, {
      move: ({ fromCreateUncertain: _doubt, ...move }) => ({ ...move, fromExternalId: page }),
      task: (task) => {
        if (!task.pendingSync?.createUncertain) return { ...task, externalId: page };
        const { createUncertain: _doubt, ...marker } = task.pendingSync;
        return { ...task, externalId: page, pendingSync: marker };
      },
      blocks: page,
    })) {
      // A fetch that landed while the create was in flight made a card of the page (#555): it goes now, or it would hold
      // the page and the removal would skip it (`removalVerdict`)
      return dropLandedDuplicates(options.source, page, taskId);
    }
    const target = tasks.value.find((el) => el.id === taskId);
    let dropped: string[] = [];
    if (target && target.source !== 'local') {
      target.externalId = created.externalId ?? target.externalId;
      // The page exists: the doubt noted before the create went out (`beginCreate`, #1091) is resolved, even while the
      // marker stays for the checklist
      if (target.externalId !== null) dropCreateUncertain(target);
      // A fetch that landed while the create was in flight made a card of the page (#555): the task that waited stays
      dropped = dropLandedDuplicates(target.source, target.externalId, taskId);
    }
    if (!options.keepMarker) clearPendingSync(taskId, revision);
    return dropped;
  }

  /**
   * A write that made or found a page of `source` has resolved (#555): every other card that already holds the page
   * is the one a fetch made of it while the write was in flight (`adoptLandedPages` leaves a page to a write under way),
   * so it is dropped here, in the same step that stores the page. `exceptTaskId` is the task that waited (it keeps its
   * `id`, position and local state, which statistics, order and timers key on); a task not on the board yet passes none.
   * Only a card that holds nothing the source lacks goes: a card a fetch made carries no `pendingSync`, no queued time
   * and no `pendingMove`, whereas another waiter a fetch handed the page to (two same-title creates in doubt) keeps its
   * marker and its notes, time and statistics, which a drop would lose without a sign. Such a card stays, the board shows
   * two cards for the page until the user sorts it out, and nothing is lost.
   * Local only: nothing is archived, deleted or pushed, and the page is not remembered in `deletedTaskIds`.
   * @returns the ids of the dropped cards (the caller removes their statistics records)
   */
  function dropLandedDuplicates(source: SourceId, externalId: string | null | undefined, exceptTaskId?: string): string[] {
    if (source === 'local' || externalId == null) return [];
    return removeCards(tasks.value.filter((el) => (
      el.source === source && el.externalId === externalId && el.id !== exceptTaskId
      && !isSyncPending(el.id) && el.pendingMove === undefined
    )));
  }

  /**
   * Phase 1 of a move to another source (#322, ADR 015): the task takes `target` as its source, loses its
   * `externalId` (the target creates its own page) and records where it came from in `pendingMove`, all in one
   * mutation. `id`, column, position, timer, tracked time and dates stay (everything is keyed by `id`). A target
   * with an upstream also gets the `pendingSync` marker, so a restart sees a task whose create is outstanding.
   * Time queued for the origin goes (the origin is being left), and the operation version moves on so a response
   * of a write still in flight to the origin is dropped. Nothing goes upstream here.
   * @returns what `restoreMoveOrigin` needs to undo it; null when there is nothing to move (unknown task,
   *   already in `target`, or a move is already outstanding)
   */
  function reassignSource(taskId: string, target: SourceId): { pendingSync: PendingSync | undefined } | null {
    const moving = tasks.value.find((el) => el.id === taskId);
    if (!moving || moving.source === target || moving.pendingMove) return null;
    const previous = { pendingSync: moving.pendingSync };
    // A create of the origin that may have landed (#538): the origin removal looks the page up
    const originDoubt = moving.source !== 'local' && moving.externalId === null ? moving.pendingSync?.createUncertain : undefined;
    // What the origin holds of the checklist (#1074): the way back sends it a sub task edit made meanwhile
    const originSubtasks = moving.source !== 'local' && sourceCan(moving.source, 'subtasks')
      ? (moving.pendingSync?.subtasksHeld ?? (moving.subtasks ?? []).filter((row) => row.externalId !== undefined)).map(copySubtask)
      : undefined;
    moving.pendingMove = {
      fromSource: moving.source,
      fromExternalId: moving.externalId,
      toSource: target,
      ...(originDoubt !== undefined ? { fromCreateUncertain: originDoubt } : {}),
      ...(moving.sourceNotPlanned !== undefined ? { fromSourceNotPlanned: moving.sourceNotPlanned } : {}),
      ...(originSubtasks !== undefined ? { fromSubtasksHeld: originSubtasks } : {}),
      ...(originSubtasks !== undefined && moving.pendingSync?.subtaskRequests ? { fromSubtaskRequests: { ...moving.pendingSync.subtaskRequests } } : {}),
      ...(originSubtasks !== undefined && moving.pendingSync?.subtaskCreatesUncertain
        ? { fromSubtaskCreatesUncertain: Object.fromEntries(Object.entries(moving.pendingSync.subtaskCreatesUncertain).map(([rowId, doubt]) => [rowId, { ...doubt }])) }
        : {}),
      // What the origin holds the task as (#781): the marker's record (a legacy one without it: "not completed", as
      // `markPendingSync` reads it), else the local status; the way back writes a status changed meanwhile from it
      ...(moving.source !== 'local'
        ? { fromUpstreamDone: moving.pendingSync ? (moving.pendingSync.upstreamDone ?? false) : moving.status === TaskStatus.Done }
        : {}),
    };
    moving.source = target;
    moving.externalId = null;
    // What the old source held the task as says nothing about the new one (#357); the marker itself stays, and
    // the move keeps the old value for its way back (`restoreMoveOrigin`)
    delete moving.sourceNotPlanned;
    delete moving.pendingSync;
    pendingSyncRevisions.delete(taskId);
    mapHelpers.delete(pendingTimeUpdates.value, taskId);
    incrementTaskOperationVersion(taskId);
    markPendingSync(taskId); // no-op for Local: it has no upstream to wait for
    // The target holds none of the rows (#1072): the commit creates each one under the new page; an id a row still has
    // names the origin's item, which the sub task step treats as stale (`nextSubtaskWrite`)
    const marked = tasks.value.find((el) => el.id === taskId);
    if (marked?.pendingSync && (marked.subtasks?.length ?? 0) > 0 && sourceCan(target, 'subtasks')) marked.pendingSync.subtasksHeld = [];
    return previous;
  }

  /**
   * Puts a task back where `pendingMove` says it came from: the undo of a move (`previous` is what
   * `reassignSource` returned, so the task carries the marker it had before) and the answer to a rejected create
   * (no `previous`: an integration origin gets a fresh marker, because the task may have changed since). Nothing
   * is called upstream, so there is nothing to revert there. A task changed inside the undo window (`heldChanged`)
   * comes back to an integration origin with a marker, so the next flush sends it what it missed. A marker without a
   * record of the checklist takes what the origin held at the move (`fromSubtasksHeld`, #1074), so a sub task edit made
   * meanwhile (noted on the target's marker, which goes) is sent too; a restored marker takes it as well, since the move's
   * record also took the origin writes that answered after the move (#1083), and a row whose create answered then takes
   * its page. With the record come the request ids and doubts of the origin's row creates that had not resolved
   * (`fromSubtaskRequests`, `fromSubtaskCreatesUncertain`), so such a row is not created a second time.
   */
  function restoreMoveOrigin(taskId: string, previous?: { pendingSync: PendingSync | undefined }): void {
    const moved = tasks.value.find((el) => el.id === taskId);
    const move = moved?.pendingMove;
    if (!moved || !move) return;
    moved.source = move.fromSource;
    moved.externalId = move.fromExternalId;
    // The origin's sub-item pages are its rows again (#1080): an origin removal that was about to trash them blocked them
    for (const page of originSubtaskPagesOf(moved)) forgetDeletedPage(page);
    if (move.fromSourceNotPlanned !== undefined) moved.sourceNotPlanned = move.fromSourceNotPlanned;
    else delete moved.sourceNotPlanned;
    delete moved.pendingMove;
    delete moved.pendingSync;
    pendingSyncRevisions.delete(taskId);
    mapHelpers.delete(pendingTimeUpdates.value, taskId);
    incrementTaskOperationVersion(taskId);
    const changedInWindow = heldChanged.delete(taskId);
    if (previous?.pendingSync) moved.pendingSync = previous.pendingSync;
    // The origin holds the task as it did when it moved, not as the local status says now (#781): a tick inside the
    // undo window or before a rejected create is then written once; a move stored without it reads as "not completed"
    if (!previous || changedInWindow) markPendingSync(taskId, move.fromUpstreamDone ?? false);
    if (move.fromSubtasksHeld !== undefined) {
      // A row whose origin create answered after the move (#1083, `withMoveSubtaskWrite`) takes the page it made, so
      // the next push creates nothing a second time
      const pageOfRow = new Map(move.fromSubtasksHeld.map((row) => [row.id, row.externalId]));
      for (const row of moved.subtasks ?? []) {
        const page = pageOfRow.get(row.id);
        if (row.externalId === undefined && page !== undefined) row.externalId = page;
      }
      // A doubt that came up after the move needs a marker to be looked up by the next push
      if (!moved.pendingSync && Object.keys(move.fromSubtaskCreatesUncertain ?? {}).length > 0) markPendingSync(taskId, move.fromUpstreamDone ?? false);
    }
    if (moved.pendingSync && move.fromSubtasksHeld !== undefined) {
      // The move's record is the newer one: it took the writes of the origin that answered after the move (#1083), the
      // restored marker was set aside at the move. Equal to it otherwise, and it fills a marker without a record (#1074)
      moved.pendingSync.subtasksHeld = move.fromSubtasksHeld.map(copySubtask);
      if (move.fromSubtaskRequests) moved.pendingSync.subtaskRequests = { ...move.fromSubtaskRequests };
      else delete moved.pendingSync.subtaskRequests;
      if (move.fromSubtaskCreatesUncertain) {
        moved.pendingSync.subtaskCreatesUncertain = Object.fromEntries(Object.entries(move.fromSubtaskCreatesUncertain).map(([rowId, doubt]) => [rowId, { ...doubt }]));
      } else delete moved.pendingSync.subtaskCreatesUncertain;
    }
    // A clear made inside the window goes to the origin (#780); a clear the restored marker held for a field set
    // again inside the window is not written any more
    const windowClears = heldClears.get(taskId);
    heldClears.delete(taskId);
    if (moved.pendingSync) {
      const next = mergeClears(moved.pendingSync.clears, {
        drop: [...((moved.timeBoxSeconds ?? 0) > 0 ? ['timeBox' as const] : []), ...(moved.isUnplanned === true ? ['unplanned' as const] : [])],
        add: windowClears,
      });
      if (next) moved.pendingSync.clears = next;
      else if (moved.pendingSync.clears !== undefined) delete moved.pendingSync.clears;
    }
    // The origin page of a create in doubt may still land (#538): the marker takes the doubt back, so the next push looks first
    if (move.fromCreateUncertain !== undefined && moved.externalId === null && moved.pendingSync && !moved.pendingSync.createUncertain) {
      moved.pendingSync = { ...moved.pendingSync, createUncertain: move.fromCreateUncertain };
    }
  }

  /**
   * The target created the page of a moving task: the task takes its `externalId` and keeps `pendingMove` (the
   * origin copy is still to be removed) and its marker. A card that a fetch made from that very page before this
   * response was stored is a duplicate of the moving task and is dropped in the same mutation.
   * @returns the ids of the dropped duplicates
   */
  function completeMoveCreate(taskId: string, externalId: string): string[] {
    const moved = tasks.value.find((el) => el.id === taskId);
    if (!moved || moved.source === 'local') return [];
    moved.externalId = externalId;
    // The doubt noted before the create went out (`beginCreate`, #1091) is resolved
    dropCreateUncertain(moved);
    return dropLandedDuplicates(moved.source, externalId, taskId);
  }

  /** The move is finished: the origin copy is gone (or nothing was there to remove). */
  function clearPendingMove(taskId: string): void {
    const moved = tasks.value.find((el) => el.id === taskId);
    if (moved) delete moved.pendingMove;
  }

  /** Moves inside their undo window (not persisted): a push or a flush must not create them upstream yet. */
  const heldMoves = new Set<string>();
  /** Held moves whose task changed inside the window (not persisted): what Undo must push to the origin. */
  const heldChanged = new Set<string>();
  /** Clears made inside a held move's window (not persisted, #780): what Undo must write to the origin. */
  const heldClears = new Map<string, PendingClear[]>();
  const holdMove = (taskId: string): void => { heldMoves.add(taskId); heldChanged.delete(taskId); heldClears.delete(taskId); };
  /** Ends the hold; the record of changes stays until `restoreMoveOrigin` reads it or the next hold resets it. */
  const releaseMove = (taskId: string): void => { heldMoves.delete(taskId); };
  const isMoveHeld = (taskId: string): boolean => heldMoves.has(taskId);

  function addPendingTimeUpdate(taskId: string, seconds: number) {
    // Only a source that stores time has anything to push (a Local or Todoist task's time is already complete)
    const owner = tasks.value.find((el) => el.id === taskId);
    if (owner && !sourceSyncsTime(owner.source)) return;
    const existing = mapHelpers.get(pendingTimeUpdates.value, taskId);
    
    if (existing) {
      existing.timeSpentSeconds += seconds;
    } else {
      mapHelpers.set(pendingTimeUpdates.value, taskId, createPendingTimeUpdate(taskId, seconds));
    }
  }

  function addTask(task: Task) {
    tasks.value.push(task);
  }

  /**
   * Plans a task for today (#353): drops its `notPlanned` marker, so it shows in the column of its status (Offen, or
   * Wartet for a waiting task, #793), at the end of the column's stored order. Nothing else about the task changes (no `updatedAt`, no `pendingSync`: no connection holds the
   * marker). Returns whether the task was not planned before.
   */
  function planTask(taskId: string): boolean {
    return planTasks([taskId]).length > 0;
  }

  /**
   * Plans several tasks at once (#356, "Alle wieder einplanen"): they land at the end of their column (Offen, or Wartet
   * for a waiting task, #793) in the order given, with one reconcile for the whole list. Ids that are unknown or already planned are skipped.
   * @returns the ids that were planned
   */
  function planTasks(taskIds: readonly string[]): string[] {
    const planned: string[] = [];
    const waiting: string[] = [];
    for (const taskId of taskIds) {
      const target = tasks.value.find((el) => el.id === taskId);
      if (!target || !isNotPlanned(target) || planned.includes(taskId)) continue;
      delete target.notPlanned;
      planned.push(taskId);
      if (target.status === TaskStatus.Waiting) waiting.push(taskId);
    }
    if (planned.length === 0) return planned;
    const boardStore = useBoardStore();
    // The reconcile appends in stored order: put the list at the end of its column in the order asked for
    boardStore.reconcileColumnsWithTasks(tasks.value);
    boardStore.moveToEndOfColumn(TaskStatus.Open, planned.filter(id => !waiting.includes(id)));
    if (waiting.length > 0) boardStore.moveToEndOfColumn(TaskStatus.Waiting, waiting);
    return planned;
  }

  /**
   * Notes what the task's source holds it as (#357, `Task.sourceNotPlanned`): the status a put-back is written as,
   * or `undefined` once the source holds it as planned. Only `useTaskSync` calls this, around its own write.
   * @returns whether the value changed
   */
  function setSourceNotPlanned(taskId: string, held: string | undefined): boolean {
    const target = tasks.value.find((el) => el.id === taskId);
    if (!target || target.sourceNotPlanned === held) return false;
    if (held === undefined) delete target.sourceNotPlanned;
    else target.sourceNotPlanned = held;
    return true;
  }

  /**
   * "Don't plan for today" (#353): takes an Offen or a Wartet task (#793) off the board. It stays in `tasks` with its status, time, notes, topic,
   * priority, timebox, source and carried-over count, leaves its column's order and goes to the top of "Alle Aufgaben" (#354). Only an Open or a
   * Waiting task can be taken off: Jetzt and Erledigt are refused (`false`), as is a task that is already not planned.
   */
  function unplanTask(taskId: string): boolean {
    return unplanTasks([taskId]).length > 0;
  }

  /**
   * Takes several Offen or Wartet tasks off the board at once (#356; #387: the fresh start the user triggers): they go to the top of "Nicht
   * geplant" in the order given, with one reconcile for the whole list. The rule per task is `unplanTask`'s: only
   * an Open or a Waiting task that is still planned; every other id is skipped. Nothing else about a task changes.
   * @returns the ids that were taken off
   */
  function unplanTasks(taskIds: readonly string[]): string[] {
    const taken: string[] = [];
    for (const taskId of taskIds) {
      const target = tasks.value.find((el) => el.id === taskId);
      if (!target || !canBeOffToday(target.status) || isNotPlanned(target)) continue;
      target.notPlanned = true;
      taken.push(taskId);
    }
    if (taken.length === 0) return taken;
    const boardStore = useBoardStore();
    boardStore.noteNotPlanned(taken);
    boardStore.reconcileColumnsWithTasks(tasks.value);
    return taken;
  }

  /**
   * Notion sub-items become sub tasks (#949, the user's yes): every task of `source` with a sub-item preview
   * (`sourceSubItems`) takes it as its checklist (a row it already holds by the same `externalId` keeps its id), and the
   * preview goes. The tasks whose pages are now rows leave kan-do's tasks at once, unless a change of theirs still waits
   * (`pendingSync`, D5: a stopped Jetzt timer's time): those stay until their push went through, the next fetch then
   * leaves them out. Nothing is written upstream and no id is noted as deleted (a later "no" brings the pages back).
   * @returns the ids of the row tasks that stayed because a change of theirs waits
   */
  function adoptSubItems(source: SourceId): string[] {
    const rowPages = new Set<string>();
    for (const task of tasks.value) {
      if (task.source !== source || !task.sourceSubItems) continue;
      const rows = mergeFetchedSubtasks(task.subtasks, task.sourceSubItems.map(copySubtask));
      for (const row of task.sourceSubItems) if (row.externalId) rowPages.add(row.externalId);
      delete task.sourceSubItems;
      if (rows && rows.length > 0) task.subtasks = rows;
    }
    if (rowPages.size === 0) return [];
    const waiting: string[] = [];
    const leaving = new Set<string>();
    for (const task of tasks.value) {
      if (task.source !== source || task.externalId === null || !rowPages.has(task.externalId)) continue;
      if (task.pendingSync !== undefined) waiting.push(task.id);
      else leaving.add(task.id);
    }
    if (leaving.size > 0) {
      const kept = tasks.value.filter((task) => !leaving.has(task.id));
      tasks.value = kept;
      pruneCarryOver(kept.map((task) => task.id));
      useBoardStore().reconcileColumnsWithTasks(kept);
    }
    return waiting;
  }

  /**
   * Removes the tasks `taskIds` of `source` that became rows and no longer have a waiting change (#949, D5): the second
   * half of `adoptSubItems` once their push went through. A task that still has a marker stays.
   */
  function dropSubItemTasks(taskIds: readonly string[]): void {
    const ids = new Set(taskIds);
    const kept = tasks.value.filter((task) => !ids.has(task.id) || task.pendingSync !== undefined);
    if (kept.length === tasks.value.length) return;
    tasks.value = kept;
    pruneCarryOver(kept.map((task) => task.id));
    useBoardStore().reconcileColumnsWithTasks(kept);
  }

  /**
   * Sub-items turned off in the settings (#949): every open row of `source`'s tasks that its source holds becomes a task
   * of its own again, not planned (under "Alle Aufgaben", #353), unless kan-do already holds its page. A ticked row is
   * not made a task here: put down as done now it would land on today's Erledigt with today's date, so the next fetch
   * brings its page as Notion holds it (#990 review). The rows go from their parents. The next fetch fills in what a
   * row does not carry (priority, time box, …).
   * @returns the rows whose create never went out (no `externalId`): the caller creates them as tasks, or they are lost
   */
  function releaseSubtasks(source: SourceId): Subtask[] {
    const held = new Set(tasks.value.filter((task) => task.source === source && task.externalId !== null).map((task) => task.externalId));
    const released: Task[] = [];
    const unsent: Subtask[] = [];
    for (const task of tasks.value) {
      if (task.source !== source || !task.subtasks) continue;
      for (const row of task.subtasks) {
        if (!row.externalId) {
          unsent.push(copySubtask(row));
          continue;
        }
        if (row.done || held.has(row.externalId)) continue;
        held.add(row.externalId);
        released.push({
          id: row.externalId,
          source,
          externalId: row.externalId,
          status: TaskStatus.Open,
          title: row.title,
          activity: null,
          topic: null,
          topicColorCode: null,
          priority: DEFAULT_PRIORITY,
          notes: '',
          timeBoxSeconds: null,
          timeSpentSeconds: 0,
          timerId: null,
          completedAt: null,
          createdAt: null,
          updatedAt: null,
          archivedAt: null,
          isUnplanned: false,
          custom: {},
          notPlanned: true,
        });
      }
      delete task.subtasks;
      if (task.pendingSync?.subtasksHeld !== undefined) delete task.pendingSync.subtasksHeld;
    }
    if (released.length === 0) return unsent;
    tasks.value = [...tasks.value, ...released];
    const boardStore = useBoardStore();
    boardStore.noteNotPlanned(released.map((task) => task.id));
    boardStore.reconcileColumnsWithTasks(tasks.value);
    return unsent;
  }

  function removeTask(id: string) {
    restoreGuard.delete(id);
    writtenAt.delete(id);
    const taskIndex = tasks.value.findIndex((el) => el.id === id);
    if (taskIndex !== -1) {
      const [removed] = tasks.value.splice(taskIndex, 1);
      // Track deleted IDs to prevent resurrection on sync: the app-level id, and the integration's id
      // when it differs (a sync fetches the task by its externalId only). The pages of its sub task rows too (#1076): a
      // source that leaves them behind (Notion) shows each as a top page while the delete runs
      for (const deletedId of [id, removed?.externalId, removed?.pendingMove?.fromExternalId, ...(removed ? subtaskPagesOf(removed) : [])]) {
        if (deletedId && !deletedTaskIds.value.includes(deletedId)) {
          deletedTaskIds.value.push(deletedId);
        }
      }
    }
  }

  function replaceTasksWith(newTasks: Array<Task>) {
    tasks.value = newTasks;
  }

  /**
   * Updates the time spent on a task
   * @param payload containing taskId and timeSpentSeconds
   * @returns true if the task is found and updated, false otherwise
   */
  function updateTaskTimespent(payload: IUpdateTimeSpentPayload): boolean {
    const task = tasks.value.find((el) => el.id === payload.taskId);
    if (!task) {
      return false;
    }

    // Update local state using proper action
    updateTask(payload.taskId, { timeSpentSeconds: payload.timeSpentSeconds });

    // Store in pending updates if task is in progress (and its source stores time)
    if (task.status === TaskStatus.Progress && sourceSyncsTime(task.source)) {
      const existing = mapHelpers.get(pendingTimeUpdates.value, task.id);
      if (existing) {
        existing.timeSpentSeconds = payload.timeSpentSeconds;
      } else {
        mapHelpers.set(pendingTimeUpdates.value, task.id, createPendingTimeUpdate(task.id, payload.timeSpentSeconds));
      }
      return true;
    }

    // If task is moved out of progress, handle sync in the sync composable
    if (mapHelpers.has(pendingTimeUpdates.value, task.id)) {
      // Remove from pending updates - sync will be handled by composable
      mapHelpers.delete(pendingTimeUpdates.value, task.id);
    }

    return true;
  }

  /**
   * Writes seconds a task timer collected (#286, `lib/liveTime`): the one store write of a checkpoint. Unlike
   * `updateTaskTimespent` it queues the new total for a source that stores time whatever the task's status is
   * now: the stop flush of a task that just left Jetzt runs after its status changed, and that move must leave the
   * queued entry in place, as the last per-second tick did before the checkpoints.
   * A push of the task in flight (#313) counts as superseded by it: see `markPendingSync` revisions.
   * `awaySeconds` (of `seconds`): counted while the user was away from the window, in `awaySpans`; only those are
   * noted for the new day's check when a timer ran across midnight (#356). `writer`: the device that writes this
   * timer, stamped with the seconds (#1343).
   * @returns false for an unknown task, a count that is not a positive number, or while a batch operation holds updates
   */
  function addTrackedSeconds(
    taskId: string,
    seconds: number,
    awaySeconds = 0,
    awaySpans: ReadonlyArray<readonly [number, number]> = [],
    writer?: TimerWriter,
  ): boolean {
    const task = tasks.value.find((el) => el.id === taskId);
    if (!task || !Number.isFinite(seconds) || seconds <= 0 || batchOperationInProgress.value) return false;

    const total = task.timeSpentSeconds + seconds;
    updateTask(taskId, { timeSpentSeconds: total });
    // The device that writes the timer says so with every write (#1343): another device on the file stays silent
    if (writer) stampTimerWriter(taskId, writer);
    // A timer that ran across midnight: what it counts from there on while the user is away is noted for the new
    // day's check (#356, D3 o); a second counted with the user in the window is never noted
    const counted = validAfterMidnight.value;
    if (counted && counted.taskId === taskId) {
      const away = Number.isFinite(awaySeconds) ? Math.min(Math.max(0, awaySeconds), seconds) : 0;
      const spans = away > 0 ? normalizeSpans([...counted.spans, ...awaySpans], startOfDayMs(counted.day)) : counted.spans;
      afterMidnight.value = { ...counted, seconds: counted.seconds + away, spans };
    }

    if (sourceSyncsTime(task.source)) {
      // A push of this task in flight (or a marker from this session) started from the older total: a new revision,
      // so its echo does not lower the total and its landing keeps this entry (#313). No marker is made here.
      const revision = pendingSyncRevisions.get(taskId);
      if (revision !== undefined) pendingSyncRevisions.set(taskId, revision + 1);
      const existing = mapHelpers.get(pendingTimeUpdates.value, taskId);
      if (existing) {
        existing.timeSpentSeconds = total;
      } else {
        mapHelpers.set(pendingTimeUpdates.value, taskId, createPendingTimeUpdate(taskId, total));
      }
    }
    return true;
  }

  /** The valid stamps whose task still exists: what a write of the record keeps (malformed data and gone tasks drop out). */
  function keptTimerWriters(): Record<string, TimerWriter> {
    const stored: unknown = timerWriters.value;
    const kept: Record<string, TimerWriter> = {};
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return kept;
    for (const [id, raw] of Object.entries(stored)) {
      const writer = sanitizeTimerWriter(raw);
      if (writer && tasks.value.some((el) => el.id === id)) kept[id] = writer;
    }
    return kept;
  }

  /** The device that writes the timer of `taskId` (#1343); null when none is stamped or the stamp is malformed. */
  function timerWriterOf(taskId: string): TimerWriter | null {
    const stored: unknown = timerWriters.value;
    if (!stored || typeof stored !== 'object' || Array.isArray(stored) || !Object.prototype.hasOwnProperty.call(stored, taskId)) return null;
    return sanitizeTimerWriter((stored as Record<string, unknown>)[taskId]);
  }

  /** Stamps `writer` as the device that writes the timer of `taskId` (#1343). No-op for an unknown task or a malformed stamp. */
  function stampTimerWriter(taskId: string, writer: TimerWriter): void {
    const valid = sanitizeTimerWriter(writer);
    if (!valid || !tasks.value.some((el) => el.id === taskId)) return;
    timerWriters.value = { ...keptTimerWriters(), [taskId]: valid };
  }

  /** The timer of `taskId` stopped: its stamp goes (no write when there is none). */
  function dropTimerWriter(taskId: string): void {
    const stored: unknown = timerWriters.value;
    if (!stored || typeof stored !== 'object' || Array.isArray(stored) || !Object.prototype.hasOwnProperty.call(stored, taskId)) return;
    const kept = keptTimerWriters();
    mapHelpers.delete(kept, taskId);
    timerWriters.value = kept;
  }

  /**
   * A user's edit of a task's total time spent (kd#4). Unlike the timer tick (`updateTaskTimespent`, which
   * accumulates and queues only for a task in Jetzt) the edit is absolute, for any status: the total is
   * written at once and, for a source that stores time, queued as an `absolute` entry. While that entry
   * exists `mergeTasks` takes the local total over a higher fetched one, and the Notion push writes the time
   * property even at 0 (otherwise the old value would come back). A running timer keeps counting from the
   * new total; a done task's completion record follows through `updateTask`. Work sessions are not touched.
   * @returns false for an unknown task or a total that is negative or not a finite number
   */
  function setTimeSpent(taskId: string, seconds: number): boolean {
    const task = tasks.value.find((el) => el.id === taskId);
    if (!task || !Number.isFinite(seconds) || seconds < 0) return false;

    // The edit is the new total: the seconds a running timer has collected but not written (#286) are not added on top
    discardLiveSeconds(taskId);
    updateTask(taskId, { timeSpentSeconds: seconds });
    // The user's total is the truth from here on: nothing counted before it is taken off by a new day (#356)
    clearAfterMidnight(taskId);

    if (sourceSyncsTime(task.source)) {
      // A new revision, so a push already in flight does not clear this edit's entry when it lands
      markPendingSync(taskId);
      const existing = mapHelpers.get(pendingTimeUpdates.value, taskId);
      if (existing) {
        existing.timeSpentSeconds = seconds;
        existing.absolute = true;
      } else {
        mapHelpers.set(pendingTimeUpdates.value, taskId, { ...createPendingTimeUpdate(taskId, seconds), absolute: true });
      }
    }
    return true;
  }

  /**
   * The timer of `taskId` ran across the local midnight that starts `day` (#356): what it counts from now on is
   * noted. Replaces an older entry (another task, or an earlier midnight: only the last one counts). Nothing is noted
   * for a day whose check already ran in this page load (`settleAfterMidnight`).
   */
  function beginAfterMidnight(taskId: string, day: string): void {
    if (!isValidDayKey(day) || !tasks.value.some((el) => el.id === taskId)) return;
    // The check of that day already ran: the question covers only the time up to it
    if (day === afterMidnightSettledDay) return;
    const current = validAfterMidnight.value;
    if (current && current.taskId === taskId && current.day === day) return;
    afterMidnight.value = { taskId, day, seconds: 0, spans: [] };
  }

  /** Drops the noted seconds: of one task (it entered Jetzt anew, the user set its time) or, without an id, any. */
  function clearAfterMidnight(taskId?: string): void {
    if (afterMidnight.value === null) return;
    if (taskId === undefined || validAfterMidnight.value?.taskId === taskId || validAfterMidnight.value === null) afterMidnight.value = null;
  }

  /**
   * The check of `day` has read the note (#387): whatever is left of it is dropped, and no note for that day starts
   * any more (`beginAfterMidnight` refuses it), so a crossing the timer sees only after the check asks nothing later.
   */
  function settleAfterMidnight(day: string): void {
    clearAfterMidnight();
    if (isValidDayKey(day)) afterMidnightSettledDay = day;
  }

  /**
   * The new day's check (#356; `useNewDay().check`, #387): hands out the seconds the timer of `taskId` counted after the local midnight that
   * starts `day` while the user was away (with the wall-clock spans they were counted in) and drops the note, whatever
   * it held, so a second call returns nothing. Changes no time: the user decides what happens to them (the
   * question of `useNewDay`, the user's decision of 2026-11-16: nothing is removed silently). Call it after the timer
   * was stopped (the stop writes the collected seconds).
   * @returns the count, or null for another task or day, no note or a malformed one
   */
  function takeAfterMidnight(taskId: string, day: string): AfterMidnightCount | null {
    const counted = validAfterMidnight.value;
    clearAfterMidnight();
    if (!counted || counted.taskId !== taskId || counted.day !== day || !tasks.value.some((el) => el.id === taskId)) return null;
    return { ...counted, spans: counted.spans.map(([from, to]) => [from, to] as [number, number]) };
  }

  /**
   * "Zeit abziehen" (#356): takes `seconds` off the task's time spent again, never more than the task holds (never
   * below zero). The lowered total is written like a user's time edit (`setTimeSpent`), so a connection that stores
   * time receives it and a fetch cannot bring the higher one back. The caller makes it happen once (the offer is
   * cleared first) and cuts the work sessions.
   * @returns the seconds taken off
   */
  function takeOffSeconds(taskId: string, seconds: number): number {
    const task = tasks.value.find((el) => el.id === taskId);
    if (!task || !Number.isFinite(seconds)) return 0;
    // The answer can come after the task was planned and started again: what its running timer has collected but
    // not written yet belongs to the total (`setTimeSpent` discards it and writes the new total)
    const before = (Number.isFinite(task.timeSpentSeconds) ? Math.max(0, task.timeSpentSeconds) : 0) + liveSecondsOf(taskId);
    const removed = Math.min(Math.floor(seconds), before);
    if (removed <= 0) return 0;
    if (!setTimeSpent(taskId, before - removed)) return 0;
    return removed;
  }

  /**
   * The user's correction of a done task's completion time (kd#131, the done day of a task marked done late).
   * Sets `completedAt` and the `completedAtCorrected` marker, which keeps the time over what the task's source
   * returns while the task stays done (`mergeTasks`). The caller (`useTaskSync.setCompletedDay`) checks the
   * limits, moves the completion record and pushes to the source; work sessions and time spent are not touched.
   * @returns false for an unknown task, a task that is not done or an invalid date
   */
  function setCompletedAt(taskId: string, completedAt: Date): boolean {
    const task = tasks.value.find((el) => el.id === taskId);
    if (!task || task.status !== TaskStatus.Done || Number.isNaN(completedAt.getTime())) return false;
    updateTask(taskId, { completedAt, completedAtCorrected: true });
    // A new revision, so a push already in flight does not mark this edit as pushed
    markPendingSync(taskId);
    return true;
  }

  /**
   * Clear pending time updates for a specific task
   */
  function clearPendingTimeUpdate(taskId: string) {
    mapHelpers.delete(pendingTimeUpdates.value, taskId);
  }

  /**
   * Clear all pending time updates
   */
  function clearAllPendingTimeUpdates(): void {
    pendingTimeUpdates.value = {};
  }

  /**
   * Set tasks array (replaces all tasks)
   * Also extracts and populates property options for select fields
   */
  function setTasks(tasksArray: Task[]): void {
    const boardStore = useBoardStore();
    tasks.value = tasksArray;
    boardStore.reconcileColumnsWithTasks(tasksArray);
    
    // Auto-populate property options store from tasks
    const propertyOptionsStore = usePropertyOptionsStore();
    propertyOptionsStore.extractOptionsFromTasks(tasksArray);
  }

  /**
   * Turns the tasks of every source except `keep` into Local tasks (same `id`, no `externalId`), pending
   * deletes in their undo window included. A switch away from an integration keeps the board's tasks and
   * never writes upstream to it again, as before #326 (the service changed, the tasks stayed).
   */
  function adoptAsLocal(keep: SourceId | null = null): void {
    const stays = (task: Pick<Task, 'source' | 'externalId'>) =>
      task.source === 'local' ? task.externalId === null : task.source === keep;
    // Nothing goes upstream any more, so the marker (and a move) goes with the source
    const adopt = (task: Task): Task => {
      if (stays(task)) return task;
      const { pendingSync: _sync, pendingMove: _move, ...rest } = task;
      return { ...rest, source: 'local', externalId: null };
    };
    if (!tasks.value.every(stays)) tasks.value = tasks.value.map(adopt);
    for (const pending of Object.values(pendingDeletes.value)) {
      if (!stays(pending.task)) pending.task = adopt(pending.task);
    }
  }

  /**
   * Starts a switch of the board to one integration (welcome, Notion setup, Todoist OAuth): that source
   * becomes the only one, the other sources' tasks become Local tasks right away (nothing goes upstream
   * to a source the user left), and the board is flagged so the first non-empty fetch replaces them.
   */
  function beginSourceSwitch(source: IntegrationSourceId): void {
    const boardStore = useBoardStore();
    boardStore.setSingleSource(source);
    boardStore.markSourceSwitchPending();
    adoptAsLocal(source);
  }

  /**
   * Unsynced work of one integration that a disconnect would discard: its tasks the source does not hold
   * yet (marker or queued time) or that are being timed (the stop queues their time), and its deletes that
   * have not reached it. Counted per task, a task with several reasons counts once.
   */
  function unsyncedOf(source: SourceId): { taskIds: string[]; pendingDeleteIds: string[] } {
    const taskIds = tasks.value
      .filter((el) => el.source === source && (isSyncPending(el.id) || (!!el.timerId && el.status === TaskStatus.Progress)))
      .map((el) => el.id);
    const pendingDeleteIds = Object.values(pendingDeletes.value)
      // A task never created at the source still has a delete to settle when its create may have landed (#538)
      .filter((pending) => (pending.task.source === source && (pending.task.externalId !== null || pending.task.pendingSync?.createUncertain !== undefined))
        || (pending.task.pendingMove?.fromSource === source && pending.task.pendingMove.fromCreateUncertain !== undefined))
      .map((pending) => pending.taskId);
    return { taskIds, pendingDeleteIds };
  }

  /**
   * Takes one integration off the board (#320): stops the timers of its tasks (their intervals; the time
   * stays queued as an unsynced change until the tasks go), removes the tasks and everything keyed by their
   * ids that is not history (column order and positions, carry-over, archive, queued time, pending deletes,
   * operation versions, status locks, markers), and removes the source from `connected` (the default falls
   * back to Local). Statistics records stay: statistics ignore sources. Deleted-id guards of its queued
   * deletes go too, so a reconnect shows the database as it is (a fresh connect). Credentials are the
   * caller's job (`useSourceConnections`, Keychain first).
   * @returns the ids of the removed tasks
   */
  function disconnectSource(source: IntegrationSourceId): string[] {
    const boardStore = useBoardStore();
    const leaving = tasks.value.filter((el) => el.source === source);
    const ids = new Set(leaving.map((el) => el.id));

    for (const leavingTask of leaving) {
      disarmTaskTimer(leavingTask.id);
      statusLocks.delete(leavingTask.id);
      pendingSyncRevisions.delete(leavingTask.id);
      mapHelpers.delete(pendingTimeUpdates.value, leavingTask.id);
      mapHelpers.delete(taskOperationVersions.value, leavingTask.id);
    }
    // A delete that never reached the source: its undo (if the toast is still open) finds nothing to restore
    for (const pending of Object.values(pendingDeletes.value)) {
      if (pending.task.source !== source) continue;
      ids.add(pending.taskId);
      undeleteTask(pending.taskId, pending.task.externalId, pending.task.pendingMove?.fromExternalId, subtaskPagesOf(pending.task));
      mapHelpers.delete(pendingDeletes.value, pending.taskId);
    }

    const remaining = tasks.value.filter((el) => el.source !== source);
    tasks.value = remaining;
    forgetTasks(ids);
    boardStore.disconnectIntegration(source);
    boardStore.reconcileColumnsWithTasks(remaining);
    return [...ids];
  }

  /** What is keyed by a task that left the store for good: its archive entry, carry-over and custom-property index entries. */
  function forgetTasks(ids: ReadonlySet<string>): void {
    archivedTaskIds.value = archivedTaskIds.value.filter((id) => !ids.has(id));
    for (const id of ids) mapHelpers.delete(carryOverByTaskId.value, id);
    for (const index of Object.values(customPropertyIndexes.value)) {
      for (const valueKey of Object.keys(index.taskIdsByValue)) {
        index.taskIdsByValue[valueKey] = (index.taskIdsByValue[valueKey] ?? []).filter((id) => !ids.has(id));
      }
    }
  }

  /**
   * Takes some tasks of one source off the board while the source stays connected: Reminders lists switched to Aus
   * (#552). Like `disconnectSource` for those tasks alone: their timers stop and nothing about them is queued or pushed,
   * and unlike a delete they are not remembered as deleted (`deletedTaskIds`), so switching the list on again brings
   * them back with the next fetch. The source itself is untouched.
   * @returns the ids that left
   */
  function dropSourceTasks(source: IntegrationSourceId, belongs: (task: Task) => boolean): string[] {
    return removeCards(tasks.value.filter((el) => el.source === source && belongs(el)));
  }

  /**
   * Takes cards off the board without remembering them as deleted: their timers stop, their locks, queued time, order
   * and carry-over go, and nothing is pushed (the shared part of `dropSourceTasks` and `dropLandedDuplicates`).
   * @returns the ids that left
   */
  function removeCards(leaving: readonly Task[]): string[] {
    if (leaving.length === 0) return [];
    const boardStore = useBoardStore();
    const ids = new Set(leaving.map((el) => el.id));

    for (const leavingTask of leaving) {
      disarmTaskTimer(leavingTask.id);
      statusLocks.delete(leavingTask.id);
      pendingSyncRevisions.delete(leavingTask.id);
      mapHelpers.delete(pendingTimeUpdates.value, leavingTask.id);
      mapHelpers.delete(taskOperationVersions.value, leavingTask.id);
    }
    const remaining = tasks.value.filter((el) => !ids.has(el.id));
    tasks.value = remaining;
    forgetTasks(ids);
    boardStore.reconcileColumnsWithTasks(remaining);
    return [...ids];
  }

  /**
   * Replaces the tasks of one source with `fetchedTasks`, leaving every other source's tasks untouched.
   * Existing tasks are matched by `(source, externalId)` (`id` for Local, which has no externalId), so a
   * task keeps its app-level `id` whatever the integration calls it. A new external task gets
   * `id = externalId` unless that id is already taken (then a generated one). Preserves local time
   * tracking, timers and in-flight status locks; skips tasks deleted locally.
   * @param source The source the tasks were fetched from (Notion, Todoist, ...)
   * @param fetchedTasks Tasks from that source's integration
   * @param options `replaceOthers` drops the Local tasks too, as the single-service merge did before #326:
   *   set by the fetch that completes a source switch (`pendingSourceSwitch`); the tasks of another
   *   connected integration stay (a connect during a pending switch, #320). A Local task
   *   whose `id` equals a fetched `externalId` is that task (a Notion -> Local -> Notion round trip): it
   *   keeps its `id` and local data and takes the source and `externalId` again. `heldTime` maps a local total
   *   to the total the source reads back for it (a unit rounding, `TaskSourceAdapter.timeHolding`): a fetched
   *   value equal to that is the local total, so it is kept as it is and queues no push (#323). `timeWritable: false`
   *   (`TaskSourceAdapter.timeWritable`, a Notion select time property, #331): the source takes no time write, so
   *   local time above the fetched value queues no push. `holdsOnlyOpenDone` (`TaskSourceAdapter.holdsOnlyOpenDone`,
   *   Todoist): the source knows no Jetzt or Wartet, so a task it reports as open keeps the column kan-do holds it in.
   *   `keepsKanDoFields` (`TaskSourceAdapter.keepsKanDoFields`, Apple Reminders, #551): the source holds neither a time box, a
   *   priority nor the ad-hoc marker, so a task already held keeps kan-do's values of them over a fetch's defaults.
   *   `startsNotPlanned` (`TaskSourceAdapter.startsNotPlanned`, Todoist, #357): an Open task seen for the first time
   *   starts not planned; a task already held is never moved by it (#387: the app moves no card by itself).
   *   `planningByDate` (`TaskSourceAdapter.planningByDate`, Apple Reminders, #553): the date is the plan. The adapter
   *   delivers `sourceNotPlanned` for a date that is not today (or today before the day has begun), and the same
   *   presence rule moves a task, with two additions: a planned card never leaves the board by a fetch (the planned to
   *   not-planned direction is ignored: a date moved in Reminders, yesterday's board while the day has not begun), and the
   *   date the user's plan wrote (`Task.reminders.wrote`) outlives the fetch while Reminders still holds it.
   *   `fetchStartedAt` (epoch ms, when the fetch began) and `pushing` (whether a write of a task is under way now,
   *   `useTaskSync.isPushing`): a task written since the fetch began, or being written, stays as it is when the
   *   list lacks it, because the list may have been read before the write (#357); the next fetch decides. A task the
   *   list contains is held the same way: the list is older than the write, so the task keeps its local state and only
   *   takes the source's `externalId` (#390).
   *   `readInParts` (`FetchedTasks.readInParts`, #392): the list was assembled from more than one read (Notion's board
   *   query, then its "not planned" query), so a page moved between the reads is in none. A task the list lacks is kept
   *   once then, and goes when the next merge's list lacks it too; a task written since the fetch began is kept once
   *   the same way (a push that keeps failing must not keep it for ever). `confirmedDrop` (the user answered "Ja" to
   *   the sync question for this list, #369): the question named the tasks the list lacks, so they go at once and
   *   the keep-once above does not apply to them; a task written since the fetch began or being written stays.
   *   `partialNotPlanned` (`FetchedTasks.partialNotPlanned`, Notion's capped "not planned" list, #357): for a task
   *   held as one of these values `fetchedTasks` is only a part of what the source holds. Such a task that the list
   *   lacks stays as it is, and so does a task with unpushed changes; every other task the list lacks is dropped.
   *   `doneTasksPartial` (`FetchedTasks.doneTasksPartial`, #952, #994: Todoist's completed-today read failed): the
   *   list's completed tasks and sub tasks may be missing, so a task the list lacks stays as it is, Done (#994) or
   *   open (completed at the source today, #999), and so does a held row the list lacks (#952); not after a
   *   `confirmedDrop`, nor a task the list names as another task's sub task row. `closesSubtasksWithTask`
   *   (`TaskSourceAdapter.closesSubtasksWithTask`, Todoist): a task held Done that the source holds open again was
   *   reopened there; its children show as fetched and a row the list lacks stays, ticked (#952).
   */
  function mergeTasks(source: SourceId, fetchedTasks: Task[], options: { replaceOthers?: boolean; heldTime?: (seconds: number) => number; timeWritable?: boolean; holdsOnlyOpenDone?: boolean; keepsKanDoFields?: boolean; startsNotPlanned?: boolean; planningByDate?: boolean; partialNotPlanned?: readonly string[]; readInParts?: boolean; confirmedDrop?: boolean; fetchStartedAt?: number; pushing?: (taskId: string, createIn?: SourceId) => boolean; doneTasksPartial?: boolean; closesSubtasksWithTask?: boolean } = {}): void {
    // The page of a create in doubt (#528) belongs to the task that waits for it, not to a card of its own
    adoptLandedPages(source, fetchedTasks, options.pushing);
    const boardStore = useBoardStore();

    // A completed switch replaces the Local tasks it adopted; another connected integration's tasks stay (#320)
    const otherTasks = tasks.value.filter(task => task.source !== source && !(options.replaceOthers && task.source === 'local'));
    const keyOf = (task: Pick<Task, 'id' | 'externalId'>) => task.externalId ?? task.id;
    const existingBySourceKey = new Map<string, Task>();
    tasks.value.forEach(task => {
      // A task moved here whose page is not created yet cannot match a fetched page (its id may equal the origin page's)
      const awaitsCreate = task.pendingMove !== undefined && task.externalId === null;
      if (task.source === source && !(source !== 'local' && awaitsCreate)) existingBySourceKey.set(keyOf(task), task);
      else if (options.replaceOthers && task.source === 'local' && source !== 'local' && !existingBySourceKey.has(task.id)) {
        existingBySourceKey.set(task.id, task);
      }
    });
    const takenIds = new Set(tasks.value.map(task => task.id));
    // The origin pages of moves that are not finished (#322): the task already lives in another source, so the
    // page this source still returns for it is not a new task. Their sub-item pages neither (#1080): once the origin page
    // is in Notion's trash they read as top pages until the move's commit trashes them too
    const movedAwayPages = new Set<string>();
    for (const task of tasks.value) {
      if (task.pendingMove?.fromSource !== source) continue;
      if (task.pendingMove.fromExternalId !== null) movedAwayPages.add(task.pendingMove.fromExternalId);
      for (const rowPage of originSubtaskPagesOf(task)) movedAwayPages.add(rowPage);
    }

    // A list is older than every write that ended after the fetch began (strictly: a write that ended in the
    // millisecond the fetch began was there before its first read) and than a write still under way (#357, #390)
    const fetchStartedAt = options.fetchStartedAt;
    const writtenSinceFetch = (taskId: string): boolean =>
      (fetchStartedAt !== undefined && (writtenAt.get(taskId) ?? 0) > fetchStartedAt) || options.pushing?.(taskId) === true;

    const mergedTasks: Task[] = [];
    fetchedTasks.forEach(fetchedFrom => {
      const fetchedTask: Task = { ...fetchedFrom, source, externalId: source === 'local' ? null : (fetchedFrom.externalId ?? fetchedFrom.id) };
      const existingTask = existingBySourceKey.get(keyOf(fetchedTask));
      // A page a live card of this source holds is that card's own (#578): the waiting task of a write that stored the
      // page a fetch had made a stray card of (#555). The page is still in the removed stray card's deleted id or
      // move origin until a held removal commits, and skipping it meanwhile would drop the card from the board
      const heldByLiveCard = source !== 'local' && existingTask !== undefined && existingTask.externalId === fetchedTask.externalId;
      if (!heldByLiveCard && fetchedTask.externalId !== null && movedAwayPages.has(fetchedTask.externalId)) return;
      const resolvedId = existingTask?.id ?? fetchedTask.id;

      // Skip tasks that were deleted locally
      if (!heldByLiveCard && [resolvedId, fetchedTask.id, fetchedTask.externalId].some(candidate => candidate !== null && deletedTaskIds.value.includes(candidate))) {
        console.log(`Skipping deleted task ${resolvedId} during merge`);
        return;
      }

      if (existingTask) {
        // Preserve local time tracking data and timer state
        const localTimeSpent = existingTask.timeSpentSeconds || 0;
        const externalTimeSpent = fetchedTask.timeSpentSeconds || 0;
        const pendingUpdate = mapHelpers.get(pendingTimeUpdates.value, resolvedId);
        const pendingLocal = pendingUpdate?.timeSpentSeconds || 0;
        // A total the user set (kd#4) wins over the fetched one, also when it is lower; otherwise the larger value stays
        const userSetTime = pendingUpdate?.absolute === true;
        const effectiveLocal = userSetTime ? localTimeSpent : Math.max(localTimeSpent, pendingLocal);
        // The source rounds time to its unit: a fetched value that is the local total as it holds it is that total,
        // not a lower (or higher) one, so the exact local seconds stay and nothing is pushed again (#323)
        const heldAsLocal = effectiveLocal > 0 && options.heldTime?.(effectiveLocal) === externalTimeSpent;

        // A task with unpushed changes (#319) keeps its local state: the fetch is older than the edit, and the
        // push that follows would otherwise send the source's stale copy back. Only the source's id is taken.
        // What the source says now also corrects the marker's note of whether it holds the task as completed (#344)
        const marker = existingTask.pendingSync;
        const heldDone = fetchedTask.status === TaskStatus.Done;
        // The same for a task written since this fetch began (#390): the list was read before the write (or while
        // it was on its way), so it carries the older state; the next fetch decides
        const base: Task = marker
          ? {
            ...existingTask,
            externalId: fetchedTask.externalId,
            ...(marker.upstreamDone !== undefined && marker.upstreamDone !== heldDone ? { pendingSync: { ...marker, upstreamDone: heldDone } } : {}),
          }
          : source !== 'local' && writtenSinceFetch(existingTask.id)
            ? { ...existingTask, externalId: fetchedTask.externalId }
            : fetchedTask;

        // Merge task: use fetched data but preserve local time tracking
        const mergedTask: Task = {
          ...base, // Use all fetched data as base
          id: existingTask.id, // The app-level identity never changes
          createdAt: earlierCreatedAt(existingTask.createdAt, base.createdAt), // A moved task keeps its first creation time
          // Keep the highest value across external and effective local (including pending)
          timeSpentSeconds: userSetTime || heldAsLocal ? effectiveLocal : Math.max(effectiveLocal, externalTimeSpent),
          timerId: existingTask.timerId, // Preserve active timer
        };

        // Sub tasks (#940). A task with unpushed changes or written since the fetch began keeps its own list with the
        // rest of its state (`base` is the held task then). Otherwise a source with sub tasks of its own says what the
        // list is (`mergeFetchedSubtasks`: a ticked row it no longer lists stays), and a source without them never
        // carries any, so what the task holds stays untouched (Local reads its own tasks back)
        if (base === fetchedTask) {
          // A task the source holds completed keeps its own list too: Todoist closes the open children with the task, so
          // its list would tick (or, unlisted, drop) every open row; the rows stay as they were and a reopen in kan-do
          // reopens the open ones (`closesSubtasksWithTask`)
          // #952: a list whose completed sub tasks may be incomplete (`doneTasksPartial`) drops no row; a task the
          // source reopened itself shows its children as fetched (Todoist leaves the ones it closed with the task closed)
          // and keeps the ones it no longer lists ticked (closed with the task, before today or, on a partial list, today);
          // the reopen wins over a partial list: a row kept open there would be dropped by the next full list
          const reopenedAtSource = options.closesSubtasksWithTask === true && existingTask.status === TaskStatus.Done;
          const unlisted = reopenedAtSource ? 'ticked' : options.doneTasksPartial === true ? 'all' : undefined;
          const rows = source !== 'local' && sourceCan(source, 'subtasks') && fetchedTask.status !== TaskStatus.Done
            ? mergeFetchedSubtasks(existingTask.subtasks, fetchedTask.subtasks, { unlisted })
            : existingTask.subtasks;
          if (rows && rows.length > 0) mergedTask.subtasks = rows;
          else delete mergedTask.subtasks;
        }

        // A source that carries no time box, priority or ad-hoc marker (Reminders, #551) leaves them to kan-do
        if (options.keepsKanDoFields) {
          mergedTask.timeBoxSeconds = existingTask.timeBoxSeconds;
          mergedTask.priority = existingTask.priority;
          mergedTask.isUnplanned = existingTask.isUnplanned;
        }

        // A source without Jetzt and Wartet (Todoist) says "open" for them too: the column is kan-do's (#357)
        if (options.holdsOnlyOpenDone && mergedTask.status === TaskStatus.Open
          && (existingTask.status === TaskStatus.Progress || existingTask.status === TaskStatus.Waiting)) {
          mergedTask.status = existingTask.status;
        }

        // Keep an in-flight local status change (e.g. an undone completion)
        const statusLock = statusLocks.get(resolvedId);
        if (statusLock) {
          mergedTask.status = statusLock.status;
          mergedTask.completedAt = statusLock.completedAt;
        }

        // "Not planned" (#353) is kan-do's own state: the held task's marker stays, but only while the task is still
        // Offen or Wartet after the merge (#793; the source moved it to Jetzt or Erledigt: it is on the board). A source with a planning state of its
        // own (#357) moves the task only when that state changed there since the last fetch: it holds the task as
        // not planned now and did not before, or the other way round (which "not planned" status it is does not
        // matter: Backlog to Someday is no move). The same answer as last time leaves kan-do's marker alone, so a
        // task kan-do planned or put back by itself stays where it is. `base` already carries what the source holds
        // now (the local value while a push is outstanding)
        const heldBefore = existingTask.sourceNotPlanned;
        const heldNow = mergedTask.sourceNotPlanned;
        if (heldNow === undefined) delete mergedTask.sourceNotPlanned;
        // A source that plans by date (#553) never takes a planned card off the board: the date moved in Reminders (or
        // yesterday's board, while the day has not begun) leaves the card where it is, and the held value stays unset
        const leavesBoard = options.planningByDate === true && heldBefore === undefined && heldNow !== undefined && !isNotPlanned(existingTask);
        if (leavesBoard) delete mergedTask.sourceNotPlanned;
        const sourceMoved = !leavesBoard && (heldBefore !== undefined) !== (heldNow !== undefined);
        const notPlannedNow = sourceMoved
          ? heldNow !== undefined && canBeOffToday(mergedTask.status)
          : existingTask.notPlanned === true && markerSurvives(existingTask.status, mergedTask.status);
        if (notPlannedNow) mergedTask.notPlanned = true;
        else delete mergedTask.notPlanned;

        // The date the user's plan wrote (#553) stays for as long as Reminders still holds it, today: a fetch carries none
        if (options.planningByDate === true) {
          const wrote = wroteOf(existingTask);
          const kept = wrote !== null && mergedTask.reminders?.due?.date === wrote.to && wrote.at >= startOfLocalDay(Date.now());
          if (mergedTask.reminders) {
            const { wrote: _fetched, ...rest } = mergedTask.reminders;
            mergedTask.reminders = kept ? { ...rest, wrote } : rest;
          }
        }

        // A done day the user corrected (kd#131) outlives the fetch while both sides hold the task as done: a
        // source without a completion date would report "now", one with a date may still hold the old day
        if (existingTask.completedAtCorrected && existingTask.completedAt && existingTask.status === TaskStatus.Done && mergedTask.status === TaskStatus.Done) {
          mergedTask.completedAt = existingTask.completedAt;
          mergedTask.completedAtCorrected = true;
        }

        // If effective local (local or pending) is greater than external, ensure pending reflects the highest local value
        if (effectiveLocal > externalTimeSpent && effectiveLocal > 0 && !heldAsLocal && options.timeWritable !== false && sourceSyncsTime(source)) {
          const existing = mapHelpers.get(pendingTimeUpdates.value, resolvedId);
          if (existing) {
            existing.timeSpentSeconds = Math.max(existing.timeSpentSeconds, effectiveLocal);
          } else {
            mapHelpers.set(pendingTimeUpdates.value, resolvedId, createPendingTimeUpdate(resolvedId, effectiveLocal));
          }
        }

        mergedTasks.push(mergedTask);
      } else {
        // New task from the source: its externalId becomes the id unless another task already uses it
        const id = takenIds.has(fetchedTask.id) ? generateTaskId() : fetchedTask.id;
        takenIds.add(id);
        // A task seen for the first time starts where its source holds it (#357), or not planned when the source
        // has no planning of its own and says so (`startsNotPlanned`); the marker is never the fetch's own
        const { notPlanned: _fetchedMarker, ...fresh } = fetchedTask;
        const startsNotPlanned = (fresh.sourceNotPlanned !== undefined || options.startsNotPlanned === true) && fresh.status === TaskStatus.Open;
        mergedTasks.push({ ...fresh, id, ...(startsNotPlanned ? { notPlanned: true as const } : {}) });
      }
    });

    // A task restored from the trash (#422, D5): a fetch that started before the restore finished does not
    // contain it, so it stays; one that contains it ends the guard (the merge above matched it normally).
    const guardNow = Date.now();
    for (const local of tasks.value) {
      const guardedAt = restoreGuard.get(local.id);
      if (guardedAt === undefined) continue;
      if (guardNow - guardedAt > RESTORE_GUARD_MS || mergedTasks.some(merged => merged.id === local.id)) {
        restoreGuard.delete(local.id);
      } else if (local.source === source) {
        mergedTasks.push(local);
      }
    }

    // A task made while the source was unreachable is not upstream yet (#319): the fetch cannot know it
    if (source !== 'local') {
      for (const local of tasks.value) {
        if (local.source === source && local.externalId === null && local.pendingSync && !mergedTasks.some(merged => merged.id === local.id)) {
          mergedTasks.push(local);
        }
      }
    }

    // A list says that a task is gone only when it was read after the task's last write (#357). A source read in
    // more than one query (Notion: the board, then "not planned") has a write that takes the page out of "not
    // planned" in neither answer when it lands between the two reads. So a task written since this fetch began, or
    // being written now, stays as it is, with what only kan-do holds (time, order, the carried-over count); the
    // next fetch read the source after the write and decides.
    // The same goes for a page the user moved at the source itself between the two reads (#392): a list read in
    // parts (`readInParts`) says "gone" only when the list before it lacked the task too.
    // Either way a task is kept once: a task the previous merge already kept is dropped now, so a push that keeps
    // failing (it stamps a write on every tick) does not keep a task gone at its source for ever.
    // A capped list (Notion's most recently edited "not planned" pages) is a part of what the source holds on top
    // of that. A task held in one of its statuses that the list lacks may only be past the cap: it stays as it is.
    // A task with unpushed changes stays too: its page may be past the cap while the change that takes it out of
    // there (a plan made offline) still waits. Everything else the list lacks is gone at the source (the board
    // query is never capped).
    // A list whose done part may be incomplete (`doneTasksPartial`, #994: Todoist's read of today's completed tasks
    // failed) lacks every task completed today: one held Done, and one held open that the user ticked off at the
    // source today (or reopened in kan-do with the reopen still waiting), which is in neither part (#999). So every
    // task it lacks stays as it is, whatever its status, for as long as the lists stay partial (a retired endpoint
    // fails every time, so keep-once would drop it at the second fetch); the first complete list decides: it lists
    // the task done, or it lacks it and the task goes. A task deleted at the source meanwhile stays until then.
    // Two exceptions: the user's "Ja" to the sync question for this list (`confirmedDrop`, #369) removes what it
    // lacks, or the question would come back at every sync; and a task the list names as a sub task row of another
    // task (indented under it at the source, #940) is listed, not lacked, so its card goes and the row stays.
    if (source !== 'local') {
      const partial = options.partialNotPlanned ?? [];
      const lackedBefore = lackedByLastMerge.get(source);
      const lackedNow = new Set<string>();
      const mergedIds = new Set(mergedTasks.map(merged => merged.id));
      const listedAsRow = new Set(fetchedTasks.flatMap(fetched => (fetched.subtasks ?? []).map(row => row.externalId)));
      for (const local of tasks.value) {
        if (local.source !== source || local.externalId === null || mergedIds.has(local.id)) continue;
        const heldPastCap = local.sourceNotPlanned !== undefined && partial.includes(local.sourceNotPlanned);
        if (partial.length > 0 && (heldPastCap || local.pendingSync !== undefined)) {
          mergedTasks.push(local);
        } else if (options.doneTasksPartial === true && options.confirmedDrop !== true && !listedAsRow.has(local.externalId)) {
          mergedTasks.push(local);
        } else if (lackedBefore?.has(local.id) !== true && ((options.readInParts === true && options.confirmedDrop !== true) || writtenSinceFetch(local.id))) {
          mergedTasks.push(local);
          lackedNow.add(local.id);
        }
      }
      lackedByLastMerge.set(source, lackedNow);
    }

    // Replace this source's tasks with the merged results
    const allTasks = [...otherTasks, ...mergedTasks];
    tasks.value = allTasks;
    pruneCarryOver(allTasks.map(t => t.id));
    boardStore.reconcileColumnsWithTasks(allTasks);

    // Auto-populate property options store from the merged tasks
    const propertyOptionsStore = usePropertyOptionsStore();
    propertyOptionsStore.extractOptionsFromTasks(allTasks);

    console.log(`Merged ${fetchedTasks.length} ${source} tasks, preserved local time data for ${mapHelpers.size(pendingTimeUpdates.value)} tasks`);

    // Backfill statistics from Done tasks after merge (use dynamic import to avoid circular dependency)
    const doneTasks = mergedTasks.filter(t => t.status === TaskStatus.Done);
    if (doneTasks.length > 0) {
      import('~/store/taskStatistics').then(({ useTaskStatisticsStore }) => {
        const statisticsStore = useTaskStatisticsStore();
        statisticsStore.syncExistingDoneTasks(doneTasks, archivedTaskIds.value);
      }).catch((error) => {
        console.warn('Failed to sync statistics after merge:', error);
      });
    }
  }

  /**
   * Set loading state
   */
  function setLoading(loading: boolean): void {
    if (import.meta.dev) {
      console.log('[TasksStore] setLoading:', loading, new Error().stack?.split('\n')[2]?.trim());
    }
    isLoading.value = loading;
  }

  /**
   * Set last sync timestamp
   */
  function setLastSyncTimestamp(timestamp: Date): void {
    lastSyncTimestamp.value = timestamp;
  }

  /**
   * Update last sync timestamp
   */
  function updateLastSyncTimestamp() {
    lastSyncTimestamp.value = new Date();
  }

  /**
   * A Local-only board was refreshed: the session-only time, and the persisted `lastSyncTimestamp` only while it is
   * empty (so a first start still stamps). Never a persisted write on a repeat, see `localRefreshedAt`.
   */
  function markLocalRefreshed(at: Date = new Date()): void {
    localRefreshedAt.value = at;
    if (lastSyncTimestamp.value === null) lastSyncTimestamp.value = at;
  }

  /**
   * Archive tasks (local UI-only state)
   * @param taskIds Array of task IDs to archive
   */
  function archiveTasks(taskIds: string[]): void {
    // Add to archived list
    const newArchived = taskIds.filter(id => !archivedTaskIds.value.includes(id));
    archivedTaskIds.value.push(...newArchived);

    // Mark archived timestamp on tasks
    taskIds.forEach(id => {
      updateTask(id, { archivedAt: new Date() });
    });

    if (import.meta.dev) {
      console.log(`Archived ${taskIds.length} tasks locally`);
    }
  }

  /**
   * Unarchive tasks (for undo functionality)
   * @param taskIds Array of task IDs to unarchive
   */
  function unarchiveTasks(taskIds: string[]): void {
    // Remove from archived list
    archivedTaskIds.value = archivedTaskIds.value.filter(
      id => !taskIds.includes(id)
    );

    // Clear archived timestamp
    taskIds.forEach(id => {
      updateTask(id, { archivedAt: null });
    });

    if (import.meta.dev) {
      console.log(`Unarchived ${taskIds.length} tasks`);
    }
  }

  /**
   * Mark a pending update as syncing
   */
  function markPendingUpdateSyncing(taskId: string): void {
    const update = mapHelpers.get(pendingTimeUpdates.value, taskId);
    if (update) {
      update.status = 'syncing';
      update.lastAttemptAt = new Date();
      update.attemptCount++;
    }
  }

  /**
   * Mark a pending update as failed
   */
  function markPendingUpdateFailed(taskId: string, errorMessage: string): void {
    const update = mapHelpers.get(pendingTimeUpdates.value, taskId);
    if (update) {
      update.status = 'failed';
      update.errorMessage = errorMessage;
      update.lastAttemptAt = new Date();
    }
  }

  /**
   * Clean up stale pending updates (older than 7 days)
   */
  function cleanupStalePendingUpdates(): void {
    const toRemove: string[] = [];
    mapHelpers.forEach(pendingTimeUpdates.value, (update, taskId) => {
      if (shouldCleanupPendingUpdate(update)) {
        toRemove.push(taskId);
      }
    });
    
    toRemove.forEach(taskId => {
      mapHelpers.delete(pendingTimeUpdates.value, taskId);
    });
    
    if (toRemove.length > 0 && import.meta.dev) {
      console.log(`Cleaned up ${toRemove.length} stale pending updates`);
    }
  }

  /**
   * Rebuild custom property index for a specific property key
   */
  function rebuildCustomPropertyIndex(propertyKey: string): void {
    const index = createCustomPropertyIndex(propertyKey, 'text'); // Default type
    
    tasks.value.forEach(task => {
      const entry = task.custom?.[propertyKey];
      if (!entry) return;
      
      // Update type from first occurrence
      if (tasks.value.indexOf(task) === 0) {
        index.valueType = entry.propType;
      }
      
      const valueKey = extractValueKey(entry.value);
      if (!index.taskIdsByValue[valueKey]) {
        index.taskIdsByValue[valueKey] = [];
      }
      setHelpers.add(index.taskIdsByValue[valueKey], task.id);
    });
    
    customPropertyIndexes.value[propertyKey] = index; // Direct assignment instead of mapHelpers.set
    
    if (import.meta.dev) {
      console.log(`Rebuilt index for property: ${propertyKey}`);
    }
  }

  /**
   * Get tasks filtered by custom property value
   */
  function getTasksWithCustomValue(propertyKey: string, valueName: string): Task[] {
    const index = customPropertyIndexes.value[propertyKey];
    if (!index) {
      // Index doesn't exist, build it on demand
      rebuildCustomPropertyIndex(propertyKey);
      const newIndex = customPropertyIndexes.value[propertyKey];
      if (!newIndex) return [];
      const taskIds = newIndex.taskIdsByValue[valueName] || [];
      return tasks.value.filter(t => taskIds.includes(t.id));
    }
    
    const taskIds = index.taskIdsByValue[valueName] || [];
    return tasks.value.filter(t => taskIds.includes(t.id));
  }

  /**
   * Clear all custom property indexes
   */
  function clearCustomPropertyIndexes(): void {
    customPropertyIndexes.value = {};
  }

  /**
   * Increment operation version for a task
   */
  function incrementTaskOperationVersion(taskId: string): number {
    const current = taskOperationVersions.value[taskId] || 0;
    const next = current + 1;
    taskOperationVersions.value[taskId] = next;
    return next;
  }
  
  /**
   * Batch update status for multiple tasks atomically
   * This prevents re-grouping between individual updates
   */
  function batchUpdateTaskStatus(taskIds: string[], status: TaskStatus): void {
    // Set batch operation flag to prevent any updates during batch
    batchOperationInProgress.value = true;
    
    // Create a new array for atomic update
    const newTasks = [...tasks.value];
    const taskIdsSet = new Set(taskIds);
    
    // Update tasks in the new array
    for (let i = 0; i < newTasks.length; i++) {
      const currentTask = newTasks[i];
      if (currentTask && taskIdsSet.has(currentTask.id)) {
        const task: Task = { ...currentTask, status };
        // "Not planned" survives between Offen and Wartet (#793), what the source held it as (#357) by `sourceHoldSurvives`, as in `updateTask`
        if (!markerSurvives(currentTask.status, status)) delete task.notPlanned;
        if (!sourceHoldSurvives(currentTask.source, currentTask.status, status)) delete task.sourceNotPlanned;

        // Track completion timestamp when moved to Done
        if (status === TaskStatus.Done && currentTask.status !== TaskStatus.Done) {
          task.completedAt = new Date();
          delete task.completedAtCorrected;
        }
        // Clear completion timestamp if moved out of Done
        if (status !== TaskStatus.Done && currentTask.status === TaskStatus.Done) {
          task.completedAt = null;
          delete task.completedAtCorrected;
        }
        
        newTasks[i] = task;
      }
    }
    
    // Apply all updates in a single reactivity trigger
    tasks.value = newTasks;
    
    // Clear batch flag after a delay to allow sync to complete
    setTimeout(() => {
      batchOperationInProgress.value = false;
    }, 2000);
  }

  /**
   * Pins a task's status/completedAt against merges until the returned token is passed to
   * `unlockTaskStatus`. A later lock on the same task supersedes this one. Returns null when the
   * task does not exist (nothing to pin; unlocking null is a no-op).
   */
  function lockTaskStatus(taskId: string): number | null {
    const current = tasks.value.find((el) => el.id === taskId);
    if (!current) return null;
    const token = ++nextStatusLockToken;
    statusLocks.set(taskId, { token, status: current.status, completedAt: current.completedAt ?? null });
    return token;
  }

  /** Releases the lock `token` owns; a no-op once a newer lock has superseded it. */
  function unlockTaskStatus(taskId: string, token: number | null): void {
    if (token !== null && statusLocks.get(taskId)?.token === token) {
      statusLocks.delete(taskId);
    }
  }

  /**
   * Get current operation version for a task
   */
  function getTaskOperationVersion(taskId: string): number {
    return taskOperationVersions.value[taskId] || 0;
  }

  /**
   * Counts the current board day for every not-done task (#99). Idempotent within a day:
   * a task first seen today starts at 0, a later day adds one, Done (or archived) drops the counter,
   * and ids no longer on the board are pruned.
   * @param today Local date key (YYYY-MM-DD)
   */
  function recordCarryOver(today: string): void {
    const next: Record<string, CarryOverEntry> = {};
    for (const current of tasks.value) {
      if (current.status === TaskStatus.Done || archivedTaskIds.value.includes(current.id)) continue;
      const entry = mapHelpers.get(carryOverByTaskId.value, current.id);
      // A day a task is not planned (#353) is no board day: its count is kept as it is and runs on once it is
      // planned again; a task that was never on the board has none yet
      if (isNotPlanned(current)) {
        if (entry) next[current.id] = entry;
        continue;
      }
      next[current.id] = entry ? advanceCarryOverEntry(entry, today) : createCarryOverEntry(today);
    }
    carryOverByTaskId.value = next;
  }

  /**
   * The fresh start (#387) took these tasks off the board on `today`: a board day already counted for `today` is
   * taken back, so the day counts only for what the user plans again (`recordCarryOver` then counts it anew). An
   * entry first seen today, or last counted on an earlier day, stays as it is. `lastOn` becomes the day before:
   * the real earlier day is not kept, and any day before today reads the same for the next count.
   */
  function takeBackCarryOver(taskIds: readonly string[], today: string): void {
    if (!isValidDayKey(today)) return;
    const [year, month, day] = today.split('-').map(Number) as [number, number, number];
    const before = localDateKey(new Date(year, month - 1, day - 1));
    for (const taskId of taskIds) {
      const entry = mapHelpers.get(carryOverByTaskId.value, taskId);
      if (!entry || entry.lastOn !== today || entry.days <= 0) continue;
      mapHelpers.set(carryOverByTaskId.value, taskId, { ...entry, days: entry.days - 1, lastOn: before });
    }
  }

  /** Drops counters for task ids that are not in `taskIds`. */
  function pruneCarryOver(taskIds: string[]): void {
    const keep = new Set(taskIds);
    for (const id of mapHelpers.keys(carryOverByTaskId.value)) {
      if (!keep.has(id)) mapHelpers.delete(carryOverByTaskId.value, id);
    }
  }

  /**
   * Sets the counters of several tasks at once (#536): the demo board's samples come with theirs. Entries of other
   * tasks stay as they are; an id in `entries` replaces its counter.
   */
  function setCarryOver(entries: Record<string, CarryOverEntry>): void {
    carryOverByTaskId.value = { ...carryOverByTaskId.value, ...entries };
  }

  /** Keep (#99): silences the nudge until CARRY_OVER_NUDGE_DAYS further days; the count runs on. */
  function keepCarryOver(taskId: string): void {
    const entry = mapHelpers.get(carryOverByTaskId.value, taskId);
    if (entry) mapHelpers.set(carryOverByTaskId.value, taskId, { ...entry, keptAtDays: entry.days });
  }

  /** Restores a counter snapshot (undo of a delete). */
  function restoreCarryOver(taskId: string, entry: CarryOverEntry | null): void {
    if (entry) mapHelpers.set(carryOverByTaskId.value, taskId, entry);
  }

  /**
   * Rewrites a topic or activity name on every task, whatever its status, and on the task snapshots of the
   * deletes still inside their undo window (#430). Both names are trimmed by the caller. A dedicated action,
   * not `updateTask`: a rename is local bookkeeping, so it sets no `pendingSync`, bumps no revision and
   * leaves `updatedAt` alone. Returns how many tasks (snapshots included) changed; nothing matching is a no-op.
   */
  function renameValue(kind: NameKind, from: string, to: string): number {
    let changed = 0;
    tasks.value = tasks.value.map((task) => {
      const renamed = renameField(task, kind, from, to);
      if (renamed !== task) changed += 1;
      return renamed;
    });
    for (const pending of Object.values(pendingDeletes.value)) {
      const renamed = renameField(pending.task, kind, from, to);
      if (renamed === pending.task) continue;
      changed += 1;
      mapHelpers.set(pendingDeletes.value, pending.taskId, { ...pending, task: renamed });
    }
    return changed;
  }

  function addPendingDelete(pending: PendingTaskDelete): void {
    mapHelpers.set(pendingDeletes.value, pending.taskId, pending);
  }

  function removePendingDelete(taskId: string): void {
    mapHelpers.delete(pendingDeletes.value, taskId);
  }

  /**
   * A row create in doubt of a deleted task is settled at the source (#1076: the delete looked for the sub-item it may have
   * made and removed it before the task's page): the doubt leaves the delete's snapshot, so a retry of the delete does not
   * look for it again. No-op when the delete or the doubt is gone.
   */
  function settleDeletedSubtaskCreate(taskId: string, rowId: string): void {
    const pending = mapHelpers.get(pendingDeletes.value, taskId);
    const marker = pending?.task.pendingSync;
    if (!pending || !marker?.subtaskCreatesUncertain || !(rowId in marker.subtaskCreatesUncertain)) return;
    const { [rowId]: _settled, ...rest } = marker.subtaskCreatesUncertain;
    const { subtaskCreatesUncertain: _all, ...bare } = marker;
    const pendingSync = Object.keys(rest).length > 0 ? { ...bare, subtaskCreatesUncertain: rest } : bare;
    mapHelpers.set(pendingDeletes.value, taskId, { ...pending, task: { ...pending.task, pendingSync } });
  }

  /**
   * An origin row whose create was in doubt when the task moved is settled at the origin (#1080, `removeLandedSubtask`):
   * its doubt leaves the move (`fromSubtaskCreatesUncertain`) of the task, or of its pending delete when the task was
   * deleted, so a retry does not look it up again. No-op when there is no such doubt.
   */
  function settleMoveSubtaskCreate(taskId: string, rowId: string): void {
    const settled = (move: PendingMove | undefined): PendingMove | null => {
      if (!move?.fromSubtaskCreatesUncertain || !(rowId in move.fromSubtaskCreatesUncertain)) return null;
      const { [rowId]: _settled, ...rest } = move.fromSubtaskCreatesUncertain;
      const { fromSubtaskCreatesUncertain: _all, ...bare } = move;
      return Object.keys(rest).length > 0 ? { ...bare, fromSubtaskCreatesUncertain: rest } : bare;
    };
    const live = tasks.value.find((el) => el.id === taskId);
    const liveMove = settled(live?.pendingMove);
    if (live && liveMove) live.pendingMove = liveMove;
    const pending = mapHelpers.get(pendingDeletes.value, taskId);
    const pendingMove = settled(pending?.task.pendingMove);
    if (pending && pendingMove) mapHelpers.set(pendingDeletes.value, taskId, { ...pending, task: { ...pending.task, pendingMove } });
  }

  /** Notes that a removal request of the delete went out (#1076, `PendingTaskDelete.sent`); no-op when it is gone. */
  function markPendingDeleteSent(taskId: string): void {
    const pending = mapHelpers.get(pendingDeletes.value, taskId);
    if (pending && pending.sent !== true) mapHelpers.set(pendingDeletes.value, taskId, { ...pending, sent: true });
  }

  function markPendingDeleteQueued(taskId: string): void {
    const pending = mapHelpers.get(pendingDeletes.value, taskId);
    if (pending) mapHelpers.set(pendingDeletes.value, taskId, { ...pending, state: 'queued' });
  }

  /** Replaces the gap slot of a pending delete (#438: its anchor's gap ended); no-op when it is gone. */
  function setPendingDeleteSlot(taskId: string, slot: NonNullable<PendingTaskDelete['slot']>): void {
    const pending = mapHelpers.get(pendingDeletes.value, taskId);
    if (pending) mapHelpers.set(pendingDeletes.value, taskId, { ...pending, slot });
  }

  /** Guards a task that was just restored from the trash against a fetch that started before (#422, D5). */
  function guardRestoredTask(id: string): void {
    restoreGuard.set(id, Date.now());
  }

  /**
   * Also remove from deleted list if task is re-added via undo. The single guard-clearing function: a trashed
   * task stays blocked in `deletedTaskIds` (no fetch re-adds it) until this runs for it (#422). `rowPages`: the pages of
   * its sub task rows (`subtaskPagesOf`, #1076), which the delete blocked with it.
   */
  function undeleteTask(id: string, externalId?: string | null, originExternalId?: string | null, rowPages: readonly string[] = []) {
    for (const deletedId of [id, externalId, originExternalId, ...rowPages]) {
      const index = deletedId ? deletedTaskIds.value.indexOf(deletedId) : -1;
      if (index > -1) {
        deletedTaskIds.value.splice(index, 1);
      }
    }
  }

  return {
    // State
    tasks,
    isLoading,
    lastSyncTimestamp,
    localRefreshedAt,
    pendingTimeUpdates,
    archivedTaskIds,
    deletedTaskIds,
    customPropertyIndexes,
    taskOperationVersions,
    carryOverByTaskId,
    pendingDeletes,
    afterMidnight,
    timerWriters,
    markerModel,
    
    // Getters
    validAfterMidnight,
    task,
    tasksOpen,
    tasksProgress,
    tasksWaiting,
    tasksDone,
    tasksNotPlanned,
    tasksDoneToday,
    tasksDonePrevious,
    archivableTaskCount,
    archivedTaskCount,
    hasPendingTimeUpdates,
    isSyncPending,
    pendingSyncTasks,
    hasPendingSync,
    hasMultipleSources,
    failedPendingUpdates,
    pendingUpdateStats,
    
    // Actions
    updateTask,
    addPendingTimeUpdate,
    markPendingSync,
    markDateWrite,
    holdSubtasks,
    subtaskRequestId,
    dropSubtaskRequest,
    markSubtaskCreateUncertain,
    beginSubtaskCreate,
    takeBackSubtaskCreate,
    unsettledSubtaskCreates,
    settleSubtaskCreate,
    noteSubtaskWrite,
    adoptSubItems,
    dropSubItemTasks,
    releaseSubtasks,
    noteStatusWritten,
    dropDateWrite,
    noteClears,
    pendingSyncRevision,
    clearPendingSync,
    recordPendingSyncFailure,
    completeCreate,
    dropLandedDuplicates,
    markCreateUncertain,
    beginCreate,
    takeBackCreate,
    claimedPages,
    holdsPage,
    forgetDeletedPage,
    blockDeletedPages,
    hasCompetingDoubt,
    adoptStrayCards,
    reassignSource,
    restoreMoveOrigin,
    completeMoveCreate,
    clearPendingMove,
    holdMove,
    releaseMove,
    isMoveHeld,
    addTask,
    planTask,
    planTasks,
    setSourceNotPlanned,
    unplanTask,
    unplanTasks,
    removeTask,
    replaceTasksWith,
    updateTaskTimespent,
    addTrackedSeconds,
    timerWriterOf,
    stampTimerWriter,
    dropTimerWriter,
    setTimeSpent,
    beginAfterMidnight,
    clearAfterMidnight,
    settleAfterMidnight,
    takeAfterMidnight,
    takeOffSeconds,
    setCompletedAt,
    clearPendingTimeUpdate,
    clearAllPendingTimeUpdates,
    setTasks,
    adoptAsLocal,
    beginSourceSwitch,
    unsyncedOf,
    disconnectSource,
    dropSourceTasks,
    mergeTasks,
    setLoading,
    setLastSyncTimestamp,
    updateLastSyncTimestamp,
    markLocalRefreshed,
    archiveTasks,
    unarchiveTasks,
    undeleteTask,
    guardRestoredTask,
    markPendingUpdateSyncing,
    markPendingUpdateFailed,
    cleanupStalePendingUpdates,
    rebuildCustomPropertyIndex,
    getTasksWithCustomValue,
    clearCustomPropertyIndexes,
    incrementTaskOperationVersion,
    getTaskOperationVersion,
    lockTaskStatus,
    unlockTaskStatus,
    batchUpdateTaskStatus,
    recordCarryOver,
    pruneCarryOver,
    takeBackCarryOver,
    setCarryOver,
    keepCarryOver,
    restoreCarryOver,
    renameValue,
    addPendingDelete,
    markPendingDeleteSent,
    settleDeletedSubtaskCreate,
    settleMoveSubtaskCreate,
    removePendingDelete,
    markPendingDeleteQueued,
    setPendingDeleteSlot,
  };
}, {
  persist: {
    key: 'tasks-store',
    // `isLoading` flips true and back on every refresh; persisted, each flip is a `data_set` that leaves the data file dirty
    // and rewrites it with identical content, which the other device sees as a change
    omit: ['localRefreshedAt', 'isLoading'],
    // Unstamped until the stored state says otherwise (#793): `afterHydrate` then knows data from before the marker counted on Wartet
    beforeHydrate: (ctx: { store: { markerModel: unknown } }) => {
      ctx.store.markerModel = 0;
    },
    afterHydrate: (ctx: { store: { tasks: Task[]; pendingDeletes?: Record<string, PendingTaskDelete>; lastSyncTimestamp?: Date | null; pendingTimeUpdates?: Record<string, PendingTimeUpdate>; markerModel: unknown; $persist: () => void } }) => {
      // Data without the stamp (#793) is from before `notPlanned` counted on a Wartet task: a marker it left on a Jetzt,
      // Wartet or Erledigt task had no effect and goes, once, so no card leaves the board with the update. The stamp is
      // set in memory; it is written with the clean-up below or with the next mutation (#273)
      const unstamped = ctx.store.markerModel !== MARKER_MODEL;
      ctx.store.markerModel = MARKER_MODEL;

      // Storage holds ISO strings; the types say Date (#376). Reviving is not a stored-shape change, so it
      // stays out of `changed` below and never writes by itself (#273). It runs on every hydrate, also
      // when no task came back: the sync time and the pending time updates live outside the tasks.
      const reviveRest = () => {
        const lastSync = reviveDate(ctx.store.lastSyncTimestamp);
        if (lastSync !== ctx.store.lastSyncTimestamp) ctx.store.lastSyncTimestamp = lastSync;
        const timeUpdates = revivePendingTimeUpdates(ctx.store.pendingTimeUpdates ?? {});
        if (timeUpdates !== (ctx.store.pendingTimeUpdates ?? {})) ctx.store.pendingTimeUpdates = timeUpdates;
      };

      const restoredTasks = ctx.store.tasks;
      // Nothing restored (no tasks-store key): reconciling with [] would wipe the persisted board order.
      if (!restoredTasks?.length && !Object.keys(ctx.store.pendingDeletes ?? {}).length) {
        reviveRest();
        return;
      }
      const boardStore = useBoardStore();

      // Tasks saved before sources existed belong to the board's only source of that time (D2). The
      // board store hydrated first (it was just created above), so its sources are already mapped.
      const fallback = legacyTaskSource(boardStore.boardConfig.sources);
      const sourcedTasks = normalizeTasks(restoredTasks ?? [], fallback);
      const sourcedDeletes = normalizePendingDeletes(ctx.store.pendingDeletes ?? {}, fallback);
      const normalizedTasks = unstamped ? dropStaleMarkers(sourcedTasks) : sourcedTasks;
      const normalizedDeletes = unstamped ? dropStaleDeleteMarkers(sourcedDeletes) : sourcedDeletes;
      const changed = normalizedTasks !== (restoredTasks ?? []) || normalizedDeletes !== (ctx.store.pendingDeletes ?? {});
      const tasks = reviveTaskDates(normalizedTasks);
      const pendingDeletes = revivePendingDeletes(normalizedDeletes);
      if (tasks !== (restoredTasks ?? [])) ctx.store.tasks = tasks;
      if (pendingDeletes !== (ctx.store.pendingDeletes ?? {})) ctx.store.pendingDeletes = pendingDeletes;
      reviveRest();

      if (tasks.length) {
        const propertyOptionsStore = usePropertyOptionsStore();
        boardStore.reconcileColumnsWithTasks(tasks);
        propertyOptionsStore.extractOptionsFromTasks(tasks);
      }

      // Hydration must not write on its own (#273): persist only when normalising changed something.
      if (!changed) return;
      try {
        ctx.store.$persist();
      } catch {
        // Storage unavailable - the normalised value is persisted on the next mutation instead.
      }
    },
    // No custom serializer needed!
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any);

// HMR support
if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useTasksStore, import.meta.hot));
}
