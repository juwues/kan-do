// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { onlyBookkeepingChanged } from '~/utils/dataFile/bookkeeping'

const task = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: id, status: 1, timeSpentSeconds: 60, timerId: null, ...extra })

describe('a task\'s timerId is bookkeeping (#1343)', () => {
  it('a change of timerId alone is held', () => {
    const sent = { tasks: [task('a', { timerId: 7 }), task('b')] }
    expect(onlyBookkeepingChanged('tasks-store', sent, { tasks: [task('a', { timerId: 12 }), task('b')] })).toBe(true)
    expect(onlyBookkeepingChanged('tasks-store', sent, { tasks: [task('a', { timerId: null }), task('b')] })).toBe(true)
  })

  it('any other change of a task, a task added or removed and a stamp change are real edits', () => {
    const sent = { tasks: [task('a', { timerId: 7 })], timerWriters: {} }
    expect(onlyBookkeepingChanged('tasks-store', sent, { tasks: [task('a', { timerId: 12, timeSpentSeconds: 70 })], timerWriters: {} })).toBe(false)
    expect(onlyBookkeepingChanged('tasks-store', sent, { tasks: [task('a', { timerId: 7 }), task('b')], timerWriters: {} })).toBe(false)
    expect(onlyBookkeepingChanged('tasks-store', sent, { tasks: [], timerWriters: {} })).toBe(false)
    expect(onlyBookkeepingChanged('tasks-store', sent, { tasks: [task('a', { timerId: 7 })], timerWriters: { a: { device: 'mac', at: 1 } } })).toBe(false)
  })
})
