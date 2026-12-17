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

/** Top-level state keys per persist key whose change alone is bookkeeping. */
export const BOOKKEEPING_PATHS: Readonly<Record<string, readonly string[]>> = {
  // When this device last synced (and the Local board's first refresh), and the carried-over counter (#99) the board
  // mount and every status change recompute for the current day
  'tasks-store': ['lastSyncTimestamp', 'carryOverByTaskId'],
  // The day-end "in flight" count (#537), recomputed on mount, return and every status change
  'taskStatistics': ['dayEndInFlight'],
  // Status, last error and last successful sync per source: what this device saw of the connection
  'integration-health-store': ['sources'],
  // When the Notion property options were last read
  'propertyOptions': ['lastSyncTimestamp'],
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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
  const skip = new Set(paths)
  const keys = new Set([...Object.keys(sent), ...Object.keys(next)])
  for (const key of keys) {
    if (skip.has(key)) continue
    if (!jsonEqual(sent[key], next[key])) return false
  }
  return true
}
