/**
 * @module dataFile/bookkeeping
 * @description The fields of the persisted stores that the app rewrites by itself, without a user action (#1328):
 * sync stamps, the board-day counters and the source health. A device that is only looked at recomputes them on every
 * start, return to the window and sync, and each such write is a "changed elsewhere" prompt or a conflict on every
 * other device that shares the data file (the cause of #1278). `appStorage` (`lib/dataStorage.ts`) keeps a change
 * that touches only these fields in its mirror and hands it to Rust together with the next real edit.
 *
 * A new field that the app writes on its own (on mount, on a timer, after a fetch) and that loses nothing when it is
 * recomputed on the next start joins this list. Content (a task, a fetched change, tracked time) never does.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * A top-level state key whose change alone is bookkeeping: by name (the whole value is bookkeeping), or with the part of
 * it that is still the user's (`userPart`): a change there is a real edit.
 */
export type BookkeepingField = string | { key: string; userPart: (value: unknown) => unknown }

/**
 * The user's Keep on a carry-over nudge (`keptAtDays`, #99) is a decision, not a count: the ids with a Keep and its value.
 * `days`, `lastOn` and `firstOn` are the board-day count the app recomputes.
 */
function keptCarryOver(value: unknown): unknown {
  if (!isRecord(value)) return value
  const kept: Record<string, unknown> = {}
  for (const [id, entry] of Object.entries(value)) {
    const keptAtDays = isRecord(entry) ? entry.keptAtDays : entry
    if (keptAtDays !== null && keptAtDays !== undefined) kept[id] = keptAtDays
  }
  return kept
}

/**
 * The tasks without their `timerId` (#1343): the interval handle of the page that runs a Jetzt timer, set anew by every
 * page load's arming (`useTaskTimerDriver`). Everything else in a task is content.
 */
function tasksWithoutTimerId(value: unknown): unknown {
  if (!Array.isArray(value)) return value
  return value.map((task: unknown) => {
    if (!isRecord(task) || !('timerId' in task)) return task
    const { timerId: _timerId, ...rest } = task
    return rest
  })
}

/** Top-level state keys per persist key whose change alone is bookkeeping. */
export const BOOKKEEPING_PATHS: Readonly<Record<string, readonly BookkeepingField[]>> = {
  // When this device last synced (and the Local board's first refresh), and the carried-over counter (#99) the board
  // mount and every status change recompute for the current day; its Keep stays a real edit. A task's `timerId`, which
  // every page load's timer arming sets anew (#1343); the rest of each task stays content
  'tasks-store': ['lastSyncTimestamp', { key: 'carryOverByTaskId', userPart: keptCarryOver }, { key: 'tasks', userPart: tasksWithoutTimerId }],
  // The day-end "in flight" count (#537), recomputed on mount, return and every status change
  'taskStatistics': ['dayEndInFlight'],
  // Status, last error and last successful sync per source: what this device saw of the connection
  'integration-health-store': ['sources'],
  // When the Notion property options were last read
  'propertyOptions': ['lastSyncTimestamp'],
}

/** Structural equality of two JSON values; object key order does not count (Rust's map sorts the keys). */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, index) => jsonEqual(item, b[index]))
  if (!isRecord(a) || !isRecord(b)) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every(key => Object.prototype.hasOwnProperty.call(b, key) && jsonEqual(a[key], b[key]))
}

/**
 * Whether `next` differs from `sent` (the value Rust holds for `storageKey`) in bookkeeping fields only, or not at
 * all. False for a store without bookkeeping fields and for a value that is not an object.
 */
export function onlyBookkeepingChanged(storageKey: string, sent: unknown, next: unknown): boolean {
  const paths = BOOKKEEPING_PATHS[storageKey]
  if (!paths || !isRecord(sent) || !isRecord(next)) return false
  const fields = new Map(paths.map(field => typeof field === 'string' ? [field, null] as const : [field.key, field.userPart] as const))
  const keys = new Set([...Object.keys(sent), ...Object.keys(next)])
  for (const key of keys) {
    if (!fields.has(key)) {
      if (!jsonEqual(sent[key], next[key])) return false
      continue
    }
    const userPart = fields.get(key)
    if (userPart && !jsonEqual(userPart(sent[key]), userPart(next[key]))) return false
  }
  return true
}
