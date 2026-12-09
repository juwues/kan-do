// @vitest-environment node
/**
 * #949: Notion sub-items in the tasks store. The fetch's preview (`sourceSubItems`) follows the source; the yes turns
 * the previews into checklists and takes the sub-item tasks off at once (one with a waiting change stays until its push
 * went through, D5); switching off in the settings brings the rows back as tasks not planned; a stored preview reads
 * tolerantly; and with sub-items on, a row added in kan-do survives a fetch that landed before its push.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useTasksStore } from '~/store/tasks'
import { useBoardStore } from '~/store/board'
import { setSourceSubtasks, normalizeTasks } from '~/lib/taskSources'
import type { Subtask, Task } from '~/types/task'
import { TaskStatus } from '~/types/taskStatus'

vi.mock('~/store/taskStatistics', () => ({
  useTaskStatisticsStore: () => ({ syncExistingDoneTasks: vi.fn(), updateTaskRecord: vi.fn() }),
}))

const row = (id: string, done = false, externalId?: string, title = `Schritt ${id}`): Subtask =>
  ({ id, title, done, ...(externalId === undefined ? {} : { externalId }) })

function makeTask(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id, source: 'notion', externalId: id, title: `Task ${id}`, status: TaskStatus.Open, activity: null,
    topic: null, topicColorCode: null, priority: 1, notes: null, timeBoxSeconds: null, timeSpentSeconds: 0, timerId: null,
    ...overrides,
  }
}

const T0 = new Date('2026-12-03T09:00:00Z').getTime()

describe('Notion sub-items in the tasks store (#949)', () => {
  let store: ReturnType<typeof useTasksStore>
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(T0)
    store = useTasksStore()
    setSourceSubtasks('notion', false)
  })
  afterEach(() => {
    vi.useRealTimers()
    setSourceSubtasks('notion', false)
  })

  const preview = [row('notion_c1', false, 'c1'), row('notion_c2', true, 'c2')]

  it('the preview follows the fetch: set, replaced, gone when the fetch has none', () => {
    store.mergeTasks('notion', [makeTask('p', { sourceSubItems: preview }), makeTask('c1')], { fetchStartedAt: T0 })
    expect(store.task('p')!.sourceSubItems?.map((r) => r.externalId)).toEqual(['c1', 'c2'])
    store.mergeTasks('notion', [makeTask('p'), makeTask('c1')], { fetchStartedAt: T0 })
    expect(store.task('p')!.sourceSubItems).toBeUndefined()
  })

  it('yes: the previews become checklists and the sub-item tasks leave at once, wherever they stand', () => {
    store.setTasks([
      makeTask('p', { sourceSubItems: preview }),
      makeTask('c1', { status: TaskStatus.Progress }),
      makeTask('c2', { status: TaskStatus.Done }),
      makeTask('other'),
    ])
    const waiting = store.adoptSubItems('notion')
    expect(waiting).toEqual([])
    expect(store.tasks.map((t) => t.id)).toEqual(['p', 'other'])
    expect(store.task('p')!.subtasks).toEqual(preview)
    expect(store.task('p')!.sourceSubItems).toBeUndefined()
  })

  it('D5: a sub-item task with a waiting change stays until its push went through, then leaves', () => {
    store.setTasks([
      makeTask('p', { sourceSubItems: preview }),
      makeTask('c1', { status: TaskStatus.Progress, pendingSync: { since: T0, attempts: 0, lastError: null } }),
    ])
    const waiting = store.adoptSubItems('notion')
    expect(waiting).toEqual(['c1'])
    store.dropSubItemTasks(waiting)
    expect(store.task('c1')).toBeDefined()
    delete store.task('c1')!.pendingSync
    store.dropSubItemTasks(waiting)
    expect(store.task('c1')).toBeNull()
  })

  it('switching off: the open rows come back as tasks not planned; a held page is not doubled', () => {
    store.setTasks([
      makeTask('p', { subtasks: [row('a', false, 'c1'), row('b', true, 'c2'), row('c', false, 'kept'), row('d', false)] }),
      makeTask('kept'),
    ])
    store.releaseSubtasks('notion')
    expect(store.task('p')!.subtasks).toBeUndefined()
    expect(store.task('c1')).toMatchObject({ externalId: 'c1', title: 'Schritt a', status: TaskStatus.Open, notPlanned: true })
    expect(store.tasks.filter((t) => t.externalId === 'kept')).toHaveLength(1)
    expect(useBoardStore().notPlannedOrder).toContain('c1')
  })

  it('switching off: a ticked row is not put on today\'s Erledigt (the next fetch brings its page as Notion holds it), an unsent row is handed back (#990 review)', () => {
    store.setTasks([
      makeTask('p', { subtasks: [row('a', false, 'c1'), row('b', true, 'c2'), row('d', false), row('e', true)] }),
    ])
    const unsent = store.releaseSubtasks('notion')
    expect(store.task('c2')).toBeNull()
    expect(store.tasks.filter((t) => t.status === TaskStatus.Done)).toHaveLength(0)
    expect(unsent.map((r) => [r.title, r.done])).toEqual([['Schritt d', false], ['Schritt e', true]])
  })

  it('sub-items on: a row added in kan-do whose create waits survives a fetch that landed before the push', () => {
    setSourceSubtasks('notion', true)
    store.setTasks([makeTask('p', { subtasks: [row('a', false, 'c1')] })])
    store.holdSubtasks('p')
    store.task('p')!.pendingSync = { since: T0, attempts: 0, lastError: null, subtasksHeld: [row('a', false, 'c1')] }
    store.task('p')!.subtasks = [row('a', false, 'c1'), row('new', false)]
    store.mergeTasks('notion', [makeTask('p', { subtasks: [row('notion_c1', false, 'c1')] })], { fetchStartedAt: T0 })
    expect(store.task('p')!.subtasks!.map((r) => r.id)).toEqual(['a', 'new'])
    // Pushed: the next fetch lists the new page, no duplicate row
    store.noteSubtaskWrite('p', { kind: 'add', row: row('new', false), order: 2 }, { externalId: 'c9' })
    delete store.task('p')!.pendingSync
    store.mergeTasks('notion', [makeTask('p', { subtasks: [row('notion_c1', false, 'c1'), row('notion_c9', false, 'c9', 'Schritt new')] })], { fetchStartedAt: T0 + 1 })
    expect(store.task('p')!.subtasks!.map((r) => [r.id, r.externalId])).toEqual([['a', 'c1'], ['new', 'c9']])
  })

  it('a stored preview reads tolerantly: malformed rows go, a list without a valid row is none', () => {
    const [good, bad] = normalizeTasks([
      { ...makeTask('p'), sourceSubItems: [{ id: 'r', title: 'x', done: false, externalId: 'c1' }, { nope: true }] },
      { ...makeTask('q'), sourceSubItems: 'kaputt' },
    ] as unknown as Task[], 'notion')
    expect(good!.sourceSubItems).toEqual([{ id: 'r', title: 'x', done: false, externalId: 'c1' }])
    expect(bad!.sourceSubItems).toBeUndefined()
  })
})
