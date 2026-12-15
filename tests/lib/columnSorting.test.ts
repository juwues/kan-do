// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { DEFAULT_COLUMN_SORTING, isDefaultSorting } from '~/lib/columnSorting'
import { TaskStatus } from '~/types/taskStatus'
import type { ColumnSorting } from '~/types/state'

describe('column default sorting (#1266)', () => {
  it('names each column its own default', () => {
    expect(DEFAULT_COLUMN_SORTING[TaskStatus.Open]).toEqual({ field: 'manual', direction: 'asc' })
    expect(DEFAULT_COLUMN_SORTING[TaskStatus.Progress]).toEqual({ field: 'manual', direction: 'asc' })
    expect(DEFAULT_COLUMN_SORTING[TaskStatus.Waiting]).toEqual({ field: 'dateUpdated', direction: 'asc' })
    expect(DEFAULT_COLUMN_SORTING[TaskStatus.Done]).toEqual({ field: 'dateCompleted', direction: 'asc' })
  })

  it.each([
    [TaskStatus.Open, { field: 'manual', direction: 'asc' }, true],
    // manual ignores the direction: any manual order is the default one
    [TaskStatus.Open, { field: 'manual', direction: 'desc' }, true],
    [TaskStatus.Open, undefined, true],
    [TaskStatus.Open, { field: 'priority', direction: 'desc' }, false],
    [TaskStatus.Open, { field: 'dateCreated', direction: 'asc' }, false],
    [TaskStatus.Waiting, { field: 'dateUpdated', direction: 'asc' }, true],
    [TaskStatus.Waiting, { field: 'dateUpdated', direction: 'desc' }, false],
    // a drag in a time-sorted column switches it to manual: that is a change there
    [TaskStatus.Waiting, { field: 'manual', direction: 'asc' }, false],
    [TaskStatus.Done, { field: 'dateCompleted', direction: 'asc' }, true],
    [TaskStatus.Done, { field: 'dateCompleted', direction: 'desc' }, false],
    [TaskStatus.Done, { field: 'manual', direction: 'asc' }, false],
    // no stored sorting sorts as manual (store/tasks.ts sortTasks): a change in a time-sorted column
    [TaskStatus.Done, undefined, false]
  ] as const)('status %s, sorting %j: default %s', (status, sorting, expected) => {
    expect(isDefaultSorting(status, sorting as ColumnSorting | undefined)).toBe(expected)
  })
})
