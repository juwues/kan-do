import { COLUMN_ITEM_SELECTOR } from "~/utils/columnItemSelector";
import type { GroupKey, LaneKey } from "~/types/boardGrouping";
import type { ColumnItem } from "~/types/columnItem";
import type { Task } from "~/types/task";
import type { TaskStatus } from "~/types/taskStatus";
import type { DeletedGap } from "~/types/deletedGap";
import { getRenderedTaskOrder, groupTasksByKey, laneIdOf, shouldTaskBeGrouped, splitIntoLanes } from "~/utils/taskGrouping";

/** Whether a node is a draggable item of a column list: a card wrapper or a collapsed stack */
export const isColumnItemNode = (el: Element): boolean => el.matches(COLUMN_ITEM_SELECTOR);

/** Whether a column list holds a draggable item node among its direct children right now */
export const listHasItemNode = (list: Element | null | undefined): boolean =>
  list !== null && list !== undefined && [...list.children].some(isColumnItemNode);

/** The key of a group's header item; a delete gap of the group's first member hangs on it (#438). */
export const stackHeaderKey = (groupKey: string): string => `stack-header:${groupKey}`;

const STACK_HEADER_PREFIX = stackHeaderKey("");

/** Whether an `afterId` is a stack header key (`stackHeaderKey`), not a card or gap id. */
export const isStackHeaderKey = (anchor: string): boolean => anchor.startsWith(STACK_HEADER_PREFIX);

/** The group key inside a header key; the prefix comes off once, group keys may contain `:`. */
export const groupKeyOfHeaderKey = (headerKey: string): string => headerKey.slice(STACK_HEADER_PREFIX.length);

const LANE_ITEM_PREFIX = "lane:";

/** The key of a lane's label item (#1131): `lane:<laneId>`. */
export const laneItemKey = (laneId: string): string => `${LANE_ITEM_PREFIX}${laneId}`;

/** The lane id of a lane item's key; the board renders it on the label (`data-lane-id`) so a delete can name the lane (#1157). */
export const laneIdOfItemKey = (itemKey: string): string => itemKey.slice(LANE_ITEM_PREFIX.length);

/** The anchor "directly under the lane's label": a delete gap of the lane's first card hangs on it (#1157). */
export const laneStartKey = (laneId: string): string => `lane-start:${laneId}`;

const LANE_START_PREFIX = laneStartKey("");

/** Whether an `afterId` is a lane start key (`laneStartKey`), not a card, gap or stack header key. */
export const isLaneStartKey = (anchor: string): boolean => anchor.startsWith(LANE_START_PREFIX);

/** The lane id inside a lane start key; the prefix comes off once, lane ids contain `:`. */
export const laneIdOfStartKey = (anchor: string): string => anchor.slice(LANE_START_PREFIX.length);

export interface BuildColumnItemsOptions {
  tasks: Task[];
  /** The key the column groups by, null when it is not grouped */
  groupKey: GroupKey | null;
  /** Groups the user has expanded */
  expandedKeys: readonly string[];
  /** Readable group name for a group key */
  groupLabel: (groupKey: string) => string;
  isMuted: (task: Task) => boolean;
  /** `groupTasksByKey(tasks, groupKey)` when the caller already computed it */
  groups?: Map<string, Task[]>;
  /** The gaps of cards deleted inside their undo window that belong to this column (#422) */
  gaps?: DeletedGap[];
  /** What the column's lanes split by (#1131); `off` or missing = no lanes. With lanes, `groups` is not used */
  laneKey?: LaneKey;
}

/** What the order of gaps reads: the task id, the anchor it hangs on and when the delete was requested. */
export type GapOrderInput = Pick<DeletedGap, "taskId" | "afterId" | "requestedAt">;

/**
 * The gaps in the order `placeGaps` lays them out when they share a place: fewer hops through other gaps first, then
 * the older delete. Each entry names the item the gap's chain ends on (`anchor`: an id, a header key, `null` = first,
 * undefined = the column end) and the number of gaps in between (`hops`). A gap whose `afterId` is another gap of the
 * list follows that gap's chain. Since #477 a gap hangs on the item that stood right in front of its card, so the
 * chain is the card order; the hops/`requestedAt` tie-break only orders gaps that still share an anchor (a delete
 * persisted by an older version, a gap re-anchored when its predecessor left). A cycle ends the walk.
 */
export function orderGaps<T extends GapOrderInput>(gaps: T[]): Array<{ gap: T; anchor: string | null | undefined; hops: number }> {
  const byId = new Map(gaps.map((gap) => [gap.taskId, gap]));
  const anchorOf = (gap: T): { anchor: string | null | undefined; hops: number } => {
    let current: T = gap;
    let hops = 0;
    const seen = new Set<string>();
    while (typeof current.afterId === "string" && byId.has(current.afterId) && !seen.has(current.taskId)) {
      seen.add(current.taskId);
      current = byId.get(current.afterId)!;
      hops += 1;
    }
    return { anchor: current.afterId, hops };
  };
  return gaps
    .map((gap) => ({ gap, ...anchorOf(gap) }))
    .sort((a, b) => a.hops - b.hops || a.gap.requestedAt - b.gap.requestedAt);
}

/**
 * Puts each gap (#422) behind the item it followed: `afterId` names a card, a collapsed stack (by any member) or
 * another gap; a gap that follows a gap stays behind it (gaps are chained through `afterId`, so the chain length orders
 * them, and a card that returns from an undo is followed by the gaps that hung on it, #477), `null` = first, and an `afterId` that is not in the list (the card left the column, undefined) means the end.
 *
 * The first member of an expanded stack hangs on its group's header key (`stackHeaderKey`, #438). That anchor
 * resolves to the header item (the gap sits between header and first member), else, with the group collapsed, to
 * the collapsed stack, else, with only one member left (`loneMembers`: group key -> that member's id), directly
 * before that card, which is where the deleted card stood; anything else goes to the end. A lane start key (#1157, the
 * first card of a lane, read behind the lane's label) resolves to directly behind that lane's label item; a lane that is
 * no longer listed is the column-end fallback. When the group's last
 * member is deleted, `deleteTaskWithUndo` has already re-pointed the gaps on the header key to the item before the
 * group (#457), so they are ordinary anchors by then; a header key with nothing left (members that left the
 * column some other way) is the column-end fallback.
 */
export function placeGaps(
  items: ColumnItem[],
  gaps: DeletedGap[],
  loneMembers?: ReadonlyMap<string, string>,
  scopeOf?: (gap: DeletedGap) => (key: string) => string,
): ColumnItem[] {
  if (gaps.length === 0) return items;
  const indexOfCard = (id: string): number => items.findIndex((item) => item.kind === "card" && item.task.id === id);
  const indexOfAnchor = (anchor: string): number =>
    items.findIndex((item) =>
      (item.kind === "card" && item.task.id === anchor) || (item.kind === "stack" && item.tasks.some((task) => task.id === anchor)),
    );
  /** Where a gap goes: behind `items[index]`, in front of it, or (-1) at the end. */
  const resolve = (anchor: string, gap: DeletedGap): { index: number; side: "after" | "before" } => {
    if (isStackHeaderKey(anchor)) {
      // With lanes (#1131) a group of the same key can stand in two lanes: its items carry the lane in their keys, and the
      // gap belongs to the lane of its own task (`scopeOf`); without lanes the scoped key is the group key itself
      const scoped = (scopeOf?.(gap) ?? ((key: string) => key))(groupKeyOfHeaderKey(anchor));
      const header = items.findIndex((item) => item.kind === "stack-header" && item.key === stackHeaderKey(scoped));
      if (header !== -1) return { index: header, side: "after" };
      const collapsed = items.findIndex((item) => item.kind === "stack" && item.key === `stack:${scoped}`);
      if (collapsed !== -1) return { index: collapsed, side: "after" };
      const lone = loneMembers?.get(scoped);
      return { index: lone === undefined ? -1 : indexOfCard(lone), side: "before" };
    }
    if (isLaneStartKey(anchor)) {
      const lane = laneItemKey(laneIdOfStartKey(anchor));
      return { index: items.findIndex((item) => item.kind === "lane" && item.key === lane), side: "after" };
    }
    return { index: indexOfAnchor(anchor), side: "after" };
  };
  const placed = orderGaps(gaps);

  const first: ColumnItem[] = [];
  const after = new Map<number, ColumnItem[]>();
  const before = new Map<number, ColumnItem[]>();
  const atEnd: ColumnItem[] = [];
  for (const { gap, anchor } of placed) {
    const item: ColumnItem = { kind: "gap", key: `gap:${gap.taskId}`, gap, itemIndex: 0 };
    if (anchor === null) {
      first.push(item);
      continue;
    }
    const { index, side } = typeof anchor === "string" ? resolve(anchor, gap) : { index: -1, side: "after" as const };
    if (index === -1) atEnd.push(item);
    else {
      const bucket = side === "after" ? after : before;
      bucket.set(index, [...(bucket.get(index) ?? []), item]);
    }
  }
  return [...first, ...items.flatMap((item, index) => [...(before.get(index) ?? []), item, ...(after.get(index) ?? [])]), ...atEnd];
}

/**
 * The column's list, one entry per rendered element, top to bottom. Without grouping every task in
 * order. With grouping: the ungrouped tasks, then each group: a collapsed group of 2+ is one stack,
 * an expanded one is a header row followed by its members as cards (`fromStack` names the group), a
 * single-card group is a card.
 *
 * The header row is not a sortable. `sortableIndex` comes from `getRenderedTaskOrder`, the same
 * order useBoardDndKit maps drops against, so it counts cards and collapsed stacks only and a header
 * never shifts it.
 */
export function buildColumnItems(options: BuildColumnItemsOptions): ColumnItem[] {
  const { tasks, groupKey, expandedKeys, groupLabel, isMuted } = options;
  const laneKey = options.laneKey ?? "off";
  const lanes = splitIntoLanes(tasks, laneKey);
  // Without lanes the one lane is the column, and a caller's precomputed groups apply; with lanes each lane groups its own
  const groupsOf = (laneTasks: Task[]) => (groupKey === null
    ? undefined
    : laneKey === "off" ? (options.groups ?? groupTasksByKey(laneTasks, groupKey)) : groupTasksByKey(laneTasks, groupKey));
  const laneGroups = lanes.map((lane) => groupsOf(lane.tasks));
  const draggableIds = getRenderedTaskOrder(tasks, groupKey, expandedKeys, laneKey === "off" ? laneGroups[0] : undefined, laneKey).draggableIds;
  const indexById = new Map(draggableIds.map((id, index) => [id, index]));
  // An id missing from the rendered order means this list and getRenderedTaskOrder disagree. Index 0
  // would collide with the first sortable, so a stray item goes past the end instead.
  const sortableIndexOf = (id: string): number => {
    const index = indexById.get(id);
    if (index !== undefined) return index;
    if (import.meta.dev) console.warn(`[columnItems] ${id} is not in the rendered task order`);
    return draggableIds.length;
  };
  const card = (
    task: Task,
    member?: { key: string; index: number; size: number; label: string },
  ): ColumnItem => ({
    kind: "card",
    key: task.id,
    task,
    muted: isMuted(task),
    itemIndex: 0,
    sortableIndex: sortableIndexOf(task.id),
    fromStack: member?.key,
    stackPosition: member && (member.index === 0 ? "first" : member.index === member.size - 1 ? "last" : "middle"),
    stackIndex: member && member.index + 1,
    stackSize: member?.size,
    stackLabel: member?.label,
  });

  const scopeIn = (laneId: string) => (key: string) => (laneKey === "off" ? key : `${laneId}\u0000${key}`);
  const items: ColumnItem[] = [];
  lanes.forEach((lane, laneIndex) => {
    const groups = laneGroups[laneIndex];
    // With lanes a stack of the same key can stand in two lanes: its item keys carry the lane (Vue keys stay unique)
    const scoped = scopeIn(lane.id);
    if (laneKey !== "off") items.push({ kind: "lane", key: laneItemKey(lane.id), label: lane.label, first: laneIndex === 0, itemIndex: 0 });
    if (groupKey === null) {
      items.push(...lane.tasks.map((task) => card(task)));
    } else {
      items.push(...lane.tasks.filter((task) => !shouldTaskBeGrouped(task, groupKey)).map((task) => card(task)));
      for (const [key, members] of groups ?? []) {
        const front = members[0];
        if (front === undefined || members.length < 2) {
          items.push(...members.map((task) => card(task)));
        } else if (expandedKeys.includes(key)) {
          const label = groupLabel(key);
          items.push({
            kind: "stack-header",
            key: stackHeaderKey(scoped(key)),
            groupKey: key,
            label,
            count: members.length,
            firstTask: front,
            itemIndex: 0,
          });
          items.push(...members.map((task, index) => card(task, { key, index, size: members.length, label })));
        } else {
          items.push({
            kind: "stack",
            key: `stack:${scoped(key)}`,
            groupKey: key,
            label: groupLabel(key),
            tasks: members,
            muted: !!members[0] && isMuted(members[0]),
            itemIndex: 0,
            sortableIndex: sortableIndexOf(front.id),
          });
        }
      }
    }
  });
  // A group of one card has no header: a gap that hung on that header goes in front of the card (#438); keyed per lane
  const loneMembers = new Map<string, string>();
  lanes.forEach((lane, laneIndex) => {
    for (const [key, members] of laneGroups[laneIndex] ?? []) {
      if (members.length === 1) loneMembers.set(scopeIn(lane.id)(key), members[0]!.id);
    }
  });
  // A header anchor names the group only (`stackHeaderKey`, read from the DOM): the gap's own task says which lane's group
  const scopeOf = laneKey === "off" ? undefined : (gap: DeletedGap) => scopeIn(laneIdOf(gap.task, laneKey));
  return placeGaps(items, options.gaps ?? [], loneMembers, scopeOf).map((item, itemIndex) => ({ ...item, itemIndex }));
}

/** The task an item stands for in a lane: a card's, a stack's front, a header's first, a gap's deleted card; none for the line */
function laneTaskOf(item: ColumnItem): Task | null {
  if (item.kind === "card") return item.task;
  if (item.kind === "stack") return item.tasks[0] ?? null;
  if (item.kind === "stack-header") return item.firstTask;
  if (item.kind === "gap") return item.gap.task;
  return null;
}

/**
 * With lanes (#1131) "Für heute" on "Alle" puts its Jetzt and Wartet cards (`extras`) into their lane, behind that lane's own
 * items, so a card never stands under another lane's label; a lane only they fill gets its label too. Lanes keep the order
 * of `splitIntoLanes` over `shown` (every card the list shows); the capacity line stays behind the item it followed. A gap
 * whose own lane has no card left (its card was the lane's only one) stays in the lane it stood in, as `buildColumnItems`
 * placed it, so the in-place undo stays during its window. `extraStatus` is null for the list's own items.
 */
export function lanedWithExtras(
  items: readonly ColumnItem[],
  extras: readonly { item: ColumnItem; status: TaskStatus }[],
  shown: readonly Task[],
  key: Exclude<LaneKey, "off">,
): { item: ColumnItem; extraStatus: TaskStatus | null }[] {
  const lanes = splitIntoLanes(shown, key);
  const present = new Set(lanes.map((lane) => lane.id));
  const byLane = new Map<string, { own: ColumnItem[]; extras: { item: ColumnItem; status: TaskStatus }[] }>();
  const bucket = (id: string) => byLane.get(id) ?? byLane.set(id, { own: [], extras: [] }).get(id)!;
  let current = "";
  for (const item of items) {
    if (item.kind === "lane") {
      current = laneIdOfItemKey(item.key);
      continue;
    }
    const task = laneTaskOf(item);
    let id = task ? laneIdOf(task, key) : current;
    // A gap of a lane that is gone: the lane it was rendered in (the first shown lane when it stood above every label)
    if (item.kind === "gap" && !present.has(id)) id = present.has(current) ? current : (lanes[0]?.id ?? id);
    current = id;
    bucket(id).own.push(item);
  }
  for (const extra of extras) {
    const task = laneTaskOf(extra.item);
    if (task) bucket(laneIdOf(task, key)).extras.push(extra);
  }
  const entries: { item: ColumnItem; extraStatus: TaskStatus | null }[] = [];
  lanes.forEach((lane, index) => {
    const members = byLane.get(lane.id);
    if (!members) return;
    entries.push({ item: { kind: "lane", key: laneItemKey(lane.id), label: lane.label, first: index === 0, itemIndex: 0 }, extraStatus: null });
    entries.push(...members.own.map((item) => ({ item, extraStatus: null })), ...members.extras.map(({ item, status }) => ({ item, extraStatus: status })));
  });
  return entries.map((entry, itemIndex) => ({ ...entry, item: { ...entry.item, itemIndex } }));
}

/** The key of the divider item (#132): one per list, so a constant. */
export const CAPACITY_ITEM_KEY = "capacity";

/**
 * Puts the capacity divider (#132) behind the item `afterKey` names and renumbers `itemIndex`. A null or unknown key
 * leaves the list as it is (the same array). The divider is no sortable: `sortableIndex` of the others is untouched.
 */
export function withCapacityItem(items: ColumnItem[], afterKey: string | null): ColumnItem[] {
  const at = afterKey === null ? -1 : items.findIndex((item) => item.key === afterKey);
  if (at === -1) return items;
  const line: ColumnItem = { kind: "capacity", key: CAPACITY_ITEM_KEY, itemIndex: 0 };
  return [...items.slice(0, at + 1), line, ...items.slice(at + 1)].map((item, itemIndex) => ({ ...item, itemIndex }));
}

/** What the capacity divider says about the list it sits in (#354, the echo on "Alle"). */
export interface CapacityLineState {
  /** The list holds the divider: the day is full */
  full: boolean;
  /** Tasks behind the divider (a collapsed stack counts its members) */
  below: number;
}

/**
 * Reads the capacity divider's place from a column's rendered items, so a reader outside the column (the echo of the
 * line on "Alle") says what the column shows: the same topic focus, the same sorting, the same stacks.
 */
export function capacityLineState(items: readonly ColumnItem[]): CapacityLineState {
  const at = items.findIndex((item) => item.kind === "capacity");
  if (at === -1) return { full: false, below: 0 };
  let below = 0;
  for (const item of items.slice(at + 1)) {
    if (item.kind === "card") below += 1;
    else if (item.kind === "stack") below += item.tasks.length;
  }
  return { full: true, below };
}
