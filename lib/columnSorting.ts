/**
 * @module columnSorting
 * @description The default sort of each board column and the test whether a column is sorted otherwise (#1266: the dot on
 * the column's sort button). Offen and Jetzt start in the manual order, Wartet with the longest wait on top and Erledigt with
 * the first completed on top. A column without a stored sorting sorts manually (`sortTasks` in store/tasks.ts), so it is
 * read as manual here too.
 */
import { TaskStatus } from '~/types/taskStatus'
import type { ColumnSorting } from '~/types/state'

const MANUAL: ColumnSorting = { field: 'manual', direction: 'asc' }

/** The board's four columns; Backlog has no column */
type ColumnStatus = TaskStatus.Open | TaskStatus.Progress | TaskStatus.Waiting | TaskStatus.Done

/** The sorting each column starts with; the board store's initial columns copy it */
export const DEFAULT_COLUMN_SORTING: Readonly<Record<ColumnStatus, Readonly<ColumnSorting>>> = Object.freeze({
  [TaskStatus.Open]: MANUAL,
  [TaskStatus.Progress]: MANUAL,
  [TaskStatus.Waiting]: { field: 'dateUpdated', direction: 'asc' },
  [TaskStatus.Done]: { field: 'dateCompleted', direction: 'asc' }
})

/** A copy of the column's default sorting, for state that is written later */
export const defaultSortingFor = (status: ColumnStatus): ColumnSorting => ({ ...DEFAULT_COLUMN_SORTING[status] })

/** The column sorts the way it starts: manual ignores the direction (one manual order) */
export function isDefaultSorting(status: TaskStatus, sorting: ColumnSorting | undefined): boolean {
  const current = sorting ?? MANUAL
  const fallback = DEFAULT_COLUMN_SORTING[status as ColumnStatus] ?? MANUAL
  if (current.field !== fallback.field) return false
  return current.field === 'manual' || current.direction === fallback.direction
}
