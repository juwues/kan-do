/**
 * @module lib/subtasks
 * @description Sub tasks (#940): the pure parts. A task's checklist is `Task.subtasks`, an ordered list of rows; this
 * module reads stored lists tolerantly, turns pasted text into titles, and holds the two halves of the sync of a source
 * that has sub tasks of its own (Todoist): the next write a push has to send (`nextSubtaskWrite`, the difference between
 * what the source holds and what the task holds) and the merge of a fetched list (`mergeFetchedSubtasks`). Nothing here
 * touches a store or a source; `useTaskSync.editSubtasks` and `tasksStore.mergeTasks` call it.
 */
import type { Subtask, Task } from '~/types/task'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A fresh id for a sub task row. kan-do's own: a source never receives it as an id (only as the request id of its create). */
export function generateSubtaskId(): string {
  return `sub_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`
}

function isExactRow(raw: Record<string, unknown>): boolean {
  const keys = Object.keys(raw).length
  return raw.externalId === undefined ? keys === 3 : keys === 4
}

/**
 * A stored list of sub tasks made valid: the input itself when every row already is (so hydration writes nothing),
 * `undefined` for anything that is not a list or holds no valid row. A row needs a non-empty string `id`, a string
 * `title` and a boolean `done`; `externalId` survives only as a non-empty string; a row with an `id` seen before and
 * anything else are dropped; unknown fields of a row go.
 */
export function normalizeSubtasks(raw: unknown): Subtask[] | undefined {
  if (!Array.isArray(raw)) return undefined
  let exact = true
  const seen = new Set<string>()
  const rows: Subtask[] = []
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id === '' || typeof entry.title !== 'string' || typeof entry.done !== 'boolean' || seen.has(entry.id)) {
      exact = false
      continue
    }
    seen.add(entry.id)
    const externalId = typeof entry.externalId === 'string' && entry.externalId !== '' ? entry.externalId : undefined
    if (entry.externalId !== externalId || !isExactRow(entry)) exact = false
    rows.push({ id: entry.id, title: entry.title, done: entry.done, ...(externalId === undefined ? {} : { externalId }) })
  }
  if (rows.length === 0) return undefined
  return exact ? (raw as Subtask[]) : rows
}

/** A copy of a row with exactly the fields of `Subtask` (what goes into a marker or onto a task). */
export function copySubtask(row: Subtask): Subtask {
  return { id: row.id, title: row.title, done: row.done, ...(row.externalId === undefined ? {} : { externalId: row.externalId }) }
}

/**
 * The titles in a typed or pasted text: one per line, list marks ("-", "*", "•", "1.", "2)") and a Markdown check box
 * ("[ ]", "[x]") cut off, blank lines left out. A single line is one title.
 */
export function parseSubtaskLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)?(?:\[[ xX]?\]\s*)?/, '').trim())
    .filter((line) => line !== '')
}

/** Whether a pasted text is a list (more than one line with content): only then the paste becomes rows. */
export function isSubtaskList(text: string): boolean {
  return parseSubtaskLines(text).length > 1
}

export interface SubtaskProgress {
  done: number
  total: number
  /** The first row that is not ticked, in list order; `null` when there is none. */
  next: Subtask | null
  /** There are rows and every one is ticked. */
  allDone: boolean
}

export function subtaskProgress(rows: readonly Subtask[] | undefined): SubtaskProgress {
  const list = rows ?? []
  const done = list.filter((row) => row.done).length
  return { done, total: list.length, next: list.find((row) => !row.done) ?? null, allDone: list.length > 0 && done === list.length }
}

/** One write of a sub task to its source. `order` is 1-based, the position among the task's rows. */
export type SubtaskWrite =
  | { kind: 'remove'; externalId: string }
  | { kind: 'title'; externalId: string; title: string }
  | { kind: 'done'; externalId: string; done: boolean }
  | { kind: 'add'; row: Subtask; order: number }
  | { kind: 'order'; externalIds: string[] }

/**
 * The next write that brings the source from `held` (what it holds, `PendingSync.subtasksHeld`) to `current` (the
 * task's list), or `null` when they agree. One write at a time, so the caller can note each one that went through and a
 * push that stops half way resumes with the rest: first the rows the user deleted (rows of `held` the list lacks; a row
 * the list has that `held` lacks is never removed), then renames and ticks of rows the source holds, then new rows in
 * list order (a new row is created open and then ticked by the next write), last the order when the sequence of the
 * rows differs.
 */
export function nextSubtaskWrite(held: readonly Subtask[], current: readonly Subtask[]): SubtaskWrite | null {
  const currentByExternalId = new Map<string, Subtask>()
  for (const row of current) if (row.externalId !== undefined) currentByExternalId.set(row.externalId, row)
  const heldIds = new Set<string>()
  for (const row of held) if (row.externalId !== undefined) heldIds.add(row.externalId)

  for (const row of held) {
    if (row.externalId !== undefined && !currentByExternalId.has(row.externalId)) return { kind: 'remove', externalId: row.externalId }
  }
  for (const row of held) {
    if (row.externalId === undefined) continue
    const now = currentByExternalId.get(row.externalId)!
    if (now.title !== row.title) return { kind: 'title', externalId: row.externalId, title: now.title }
    if (now.done !== row.done) return { kind: 'done', externalId: row.externalId, done: now.done }
  }
  for (let index = 0; index < current.length; index++) {
    const row = current[index]!
    // A row with an id the source does not hold (`held` lacks it) is created like a row without one: the id is stale
    if (row.externalId === undefined || !heldIds.has(row.externalId)) return { kind: 'add', row, order: index + 1 }
  }
  const wanted = current.map((row) => row.externalId!)
  const have = held.map((row) => row.externalId!)
  return wanted.some((id, index) => id !== have[index]) ? { kind: 'order', externalIds: wanted } : null
}

/**
 * `held` after `write` went through. An add needs the id the source gave the row (`externalId`); the new row is held
 * open, at the end. Returns a new list.
 */
export function applySubtaskWrite(held: readonly Subtask[], write: SubtaskWrite, externalId?: string): Subtask[] {
  switch (write.kind) {
    case 'remove':
      return held.filter((row) => row.externalId !== write.externalId)
    case 'title':
      return held.map((row) => (row.externalId === write.externalId ? { ...row, title: write.title } : row))
    case 'done':
      return held.map((row) => (row.externalId === write.externalId ? { ...row, done: write.done } : row))
    case 'add':
      return externalId === undefined ? [...held] : [...held, { id: write.row.id, title: write.row.title, done: false, externalId }]
    case 'order': {
      const byId = new Map(held.map((row) => [row.externalId, row]))
      const ordered = write.externalIds.flatMap((id) => byId.get(id) ?? [])
      return [...ordered, ...held.filter((row) => !write.externalIds.includes(row.externalId ?? ''))]
    }
  }
}

/**
 * The list a task takes from a fetch of a source with sub tasks of its own, when no change of the task waits
 * (`mergeTasks`). `fetched` is what the source lists, in its order, each row with its `externalId`.
 * - a fetched row the task already holds (same `externalId`) keeps the row's own `id` and takes title and done state;
 * - a fetched row the task does not hold is new;
 * - a held row the list lacks: a ticked one stays (a source that lists only today's completed items, Todoist, would
 *   otherwise make the count jump back over night), and so does a row the source never held (no `externalId`: typed
 *   here, never dropped by a fetch); an open one the source held is gone there and goes.
 * The order is the source's; a kept row stands after the row it followed before.
 * `unlisted` changes what happens to a held row the list lacks (#952): `'all'` keeps it as it is (the list's completed
 * items may be incomplete: Todoist's completed-today read failed, so a lacking row may only be completed there); `'ticked'`
 * keeps it ticked (the source reopened a task it had closed with its children: a lacking row was closed with it before
 * today, Todoist lists only today's completed items). A row the source never held stays as it is either way.
 * Returns `undefined` when nothing is left.
 */
export function mergeFetchedSubtasks(
  local: readonly Subtask[] | undefined,
  fetched: readonly Subtask[] | undefined,
  options: { unlisted?: 'all' | 'ticked' } = {},
): Subtask[] | undefined {
  const held = local ?? []
  const localByExternalId = new Map<string, Subtask>()
  for (const row of held) if (row.externalId !== undefined) localByExternalId.set(row.externalId, row)
  const listed = new Set<string>()
  const merged: Subtask[] = []
  for (const row of fetched ?? []) {
    if (row.externalId === undefined || listed.has(row.externalId)) continue
    listed.add(row.externalId)
    merged.push({ id: localByExternalId.get(row.externalId)?.id ?? row.id, title: row.title, done: row.done, externalId: row.externalId })
  }
  // Kept rows go back in after the row they followed (walking the old list in order keeps their own order too)
  let anchor: string | null = null
  for (const row of held) {
    if (row.externalId !== undefined && listed.has(row.externalId)) {
      anchor = row.id
      continue
    }
    const stays = row.externalId === undefined || row.done || options.unlisted !== undefined
    if (!stays) continue
    const after = anchor === null ? -1 : merged.findIndex((entry) => entry.id === anchor)
    const ticked = options.unlisted === 'ticked' && row.externalId !== undefined
    merged.splice(after + 1, 0, ticked ? { ...copySubtask(row), done: true } : copySubtask(row))
    anchor = row.id
  }
  return merged.length > 0 ? merged : undefined
}

/** Whether two lists hold the same rows in the same order (ids, titles, done states, external ids). */
export function sameSubtasks(a: readonly Subtask[] | undefined, b: readonly Subtask[] | undefined): boolean {
  const left = a ?? []
  const right = b ?? []
  return left.length === right.length
    && left.every((row, index) => {
      const other = right[index]!
      return row.id === other.id && row.title === other.title && row.done === other.done && row.externalId === other.externalId
    })
}

/**
 * The source items of a task's checklist (#1076): the external ids of its rows, then those the source still holds for a
 * row removal not yet pushed (`pendingSync.subtasksHeld`), each once. A delete of a task whose source leaves sub tasks
 * behind (`leavesSubtasksOnRemove`) removes these after the task, and the fetch skips them as deleted meanwhile.
 */
export function subtaskPagesOf(task: Pick<Task, 'subtasks' | 'pendingSync'>): string[] {
  const pages: string[] = []
  for (const row of [...(task.subtasks ?? []), ...(task.pendingSync?.subtasksHeld ?? [])]) {
    if (row.externalId !== undefined && !pages.includes(row.externalId)) pages.push(row.externalId)
  }
  return pages
}

/**
 * The source items of a moved task's origin checklist (#1080): the external ids of what the origin held when the task
 * moved (`pendingMove.fromSubtasksHeld`, #1074), each once. A move whose origin leaves sub tasks behind
 * (`leavesSubtasksOnRemove`) removes these after the origin page; empty without an outstanding move or a record.
 */
export function originSubtaskPagesOf(task: Pick<Task, 'pendingMove'>): string[] {
  const pages: string[] = []
  for (const row of task.pendingMove?.fromSubtasksHeld ?? []) {
    if (row.externalId !== undefined && !pages.includes(row.externalId)) pages.push(row.externalId)
  }
  return pages
}

/**
 * A deleted task's snapshot that took a page a create made (#1092: a trash entry or its queued delete took the page of a
 * restore's create in doubt, `tasksStore.adoptLandedPages`): the page holds none of its rows, and the row items its
 * external ids name went with the old page. The rows lose those ids and the marker records that the page holds none of
 * them (`subtasksHeld: []`, without the old page's row requests and doubts), so a restore un-archives none of them and
 * the push makes each row anew under the page, as after any create of a new page (#1072). A snapshot without rows is
 * returned as it is; `since` stamps a marker the snapshot did not have.
 */
export function withoutRowPages(task: Task, since: number = Date.now()): Task {
  const rows = task.subtasks ?? []
  if (rows.length === 0) return task
  const { subtaskRequests: _requests, subtaskCreatesUncertain: _doubts, ...marker } = task.pendingSync ?? { since, attempts: 0, lastError: null }
  return {
    ...task,
    subtasks: rows.map(({ externalId: _gone, ...row }) => row),
    pendingSync: { ...marker, subtasksHeld: [] },
  }
}
