// @vitest-environment node
/**
 * #940: sub tasks in `mergeTasks`. A source with sub tasks of its own (Todoist) says what the list is when nothing of
 * the task waits; a task with an unpushed change, one being pushed or one written since the fetch began keeps its own
 * list; a source without sub tasks never touches a list; and the marker's record (`holdSubtasks`, `noteSubtaskWrite`).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useTasksStore } from '~/store/tasks'
import type { Subtask, Task } from '~/types/task'
import type { SourceId } from '~/types/taskSource'
import { TaskStatus } from '~/types/taskStatus'

vi.mock('~/store/taskStatistics', () => ({
  useTaskStatisticsStore: () => ({ syncExistingDoneTasks: vi.fn(), updateTaskRecord: vi.fn() }),
}))

const row = (id: string, done = false, externalId?: string, title = `Schritt ${id}`): Subtask =>
  ({ id, title, done, ...(externalId === undefined ? {} : { externalId }) })

function makeTask(id: string, source: SourceId, overrides: Partial<Task> = {}): Task {
  return {
    id, source, externalId: source === 'local' ? null : id, title: `Task ${id}`, status: TaskStatus.Open, activity: null,
    topic: null, topicColorCode: null, priority: 1, notes: null, timeBoxSeconds: null, timeSpentSeconds: 0, timerId: null,
    ...overrides,
  }
}

const T0 = new Date('2026-11-30T09:00:00Z').getTime()
/** What Todoist lists: each row under its own id */
const listed = (...rows: Subtask[]) => rows.map((entry) => ({ ...entry, id: entry.externalId! }))

describe('mergeTasks with sub tasks (#940)', () => {
  let store: ReturnType<typeof useTasksStore>
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(T0)
    store = useTasksStore()
  })
  afterEach(() => vi.useRealTimers())

  const held = [row('s1', false, 'c1'), row('s2', true, 'c2'), row('s3', false, 'c3')]

  it('a task seen for the first time takes the fetched rows', () => {
    store.mergeTasks('todoist', [makeTask('p', 'todoist', { subtasks: listed(...held) })])
    expect(store.task('p')!.subtasks?.map((entry) => entry.externalId)).toEqual(['c1', 'c2', 'c3'])
  })

  it('nothing waits: title, done state and order come from the source, kan-do\'s row ids stay', () => {
    store.setTasks([makeTask('p', 'todoist', { subtasks: held })])
    store.mergeTasks('todoist', [makeTask('p', 'todoist', { subtasks: listed(row('x', true, 'c3', 'Neu'), row('x', false, 'c1', 'Schritt s1')) })], { fetchStartedAt: T0 })
    // `c2` is ticked and no longer listed: it stays after the row it followed; an open row the list lacks would go
    expect(store.task('p')!.subtasks).toEqual([row('s3', true, 'c3', 'Neu'), row('s1', false, 'c1'), row('s2', true, 'c2')])
  })

  it('an open row the source no longer lists goes; the last one leaves no list', () => {
    store.setTasks([makeTask('p', 'todoist', { subtasks: [row('s1', false, 'c1')] })])
    store.mergeTasks('todoist', [makeTask('p', 'todoist')], { fetchStartedAt: T0 })
    expect(store.task('p')!.subtasks).toBeUndefined()
  })

  it('an unpushed change: the task keeps its own list, and the record of what the source holds stays', () => {
    store.setTasks([makeTask('p', 'todoist', { subtasks: held })])
    store.holdSubtasks('p')
    store.task('p')!.subtasks = [...held, row('new')]
    store.mergeTasks('todoist', [makeTask('p', 'todoist', { subtasks: listed(row('x', true, 'c1')) })], { fetchStartedAt: T0 })
    expect(store.task('p')!.subtasks).toEqual([...held, row('new')])
    expect(store.task('p')!.pendingSync?.subtasksHeld).toEqual(held)
  })

  it('a list read before the push went through does not take the pushed rows away', () => {
    store.setTasks([makeTask('p', 'todoist', { subtasks: held })])
    vi.setSystemTime(T0 + 200)
    const revision = store.holdSubtasks('p')
    const added = row('new')
    store.task('p')!.subtasks = [...held, added]
    store.noteSubtaskWrite('p', { kind: 'add', row: added, order: 4 }, { externalId: 'c4' })
    vi.setSystemTime(T0 + 500)
    store.clearPendingSync('p', revision)
    // The fetch began at T0, before the create: its list lacks `c4`
    store.mergeTasks('todoist', [makeTask('p', 'todoist', { subtasks: listed(...held) })], { fetchStartedAt: T0 })
    expect(store.task('p')!.subtasks?.map((entry) => entry.externalId)).toEqual(['c1', 'c2', 'c3', 'c4'])
    // The next list has it: the same four rows, none twice
    vi.setSystemTime(T0 + 5000)
    store.mergeTasks('todoist', [makeTask('p', 'todoist', { subtasks: listed(...held, row('x', false, 'c4', 'Schritt new')) })], { fetchStartedAt: T0 + 4000 })
    expect(store.task('p')!.subtasks).toEqual([...held, row('new', false, 'c4')])
  })

  it('a task being pushed keeps its list', () => {
    store.setTasks([makeTask('p', 'todoist', { subtasks: [...held, row('new')] })])
    store.mergeTasks('todoist', [makeTask('p', 'todoist', { subtasks: listed(...held) })], { fetchStartedAt: T0, pushing: (id) => id === 'p' })
    expect(store.task('p')!.subtasks?.map((entry) => entry.id)).toEqual(['s1', 's2', 's3', 'new'])
  })

  it('a source without sub tasks never carries or drops a list (a Local task keeps its own)', () => {
    store.setTasks([makeTask('l', 'local', { subtasks: [row('a'), row('b', true)] })])
    store.mergeTasks('local', [makeTask('l', 'local')])
    expect(store.task('l')!.subtasks).toEqual([row('a'), row('b', true)])
  })

  describe('a list whose completed tasks and sub tasks may be incomplete (#952: Todoist\'s completed-today read failed)', () => {
    it('no row goes: an open row the list lacks stays open with its own id, a ticked one stays ticked', () => {
      store.setTasks([makeTask('p', 'todoist', { subtasks: held })])
      store.mergeTasks('todoist', [makeTask('p', 'todoist', { subtasks: listed(row('x', false, 'c3', 'Neu')) })], { fetchStartedAt: T0, doneTasksPartial: true })
      expect(store.task('p')!.subtasks).toEqual([row('s1', false, 'c1'), row('s2', true, 'c2'), row('s3', false, 'c3', 'Neu')])
    })

    it('the next full list ticks a row completed at the source under the same row id', () => {
      store.setTasks([makeTask('p', 'todoist', { subtasks: held })])
      store.mergeTasks('todoist', [makeTask('p', 'todoist', { subtasks: listed(row('x', true, 'c2', 'Schritt s2'), row('x', false, 'c3', 'Schritt s3')) })], { fetchStartedAt: T0, doneTasksPartial: true })
      store.mergeTasks('todoist', [makeTask('p', 'todoist', { subtasks: listed(row('x', true, 'c1', 'Schritt s1'), row('x', true, 'c2', 'Schritt s2'), row('x', false, 'c3', 'Schritt s3')) })], { fetchStartedAt: T0 })
      expect(store.task('p')!.subtasks).toEqual([row('s1', true, 'c1'), row('s2', true, 'c2'), row('s3', false, 'c3')])
    })

    it('a task with no list in the fetch keeps every row', () => {
      store.setTasks([makeTask('p', 'todoist', { subtasks: [row('s1', false, 'c1')] })])
      store.mergeTasks('todoist', [makeTask('p', 'todoist')], { fetchStartedAt: T0, doneTasksPartial: true })
      expect(store.task('p')!.subtasks).toEqual([row('s1', false, 'c1')])
    })
  })

  describe('a reopen made at a source that closes the sub tasks with the task (#952)', () => {
    const doneTask = () => makeTask('p', 'todoist', { status: TaskStatus.Done, subtasks: held })

    it('the rows show as fetched (closed children ticked); a row the list lacks stays, ticked; nothing is marked', () => {
      store.setTasks([doneTask()])
      // Todoist lists `c1` closed (today), `c3` not at all (closed before today), `c2` not at all (ticked)
      store.mergeTasks('todoist', [makeTask('p', 'todoist', { subtasks: listed(row('x', true, 'c1', 'Schritt s1')) })], { fetchStartedAt: T0, closesSubtasksWithTask: true })
      const merged = store.task('p')!
      expect(merged.status).toBe(TaskStatus.Open)
      expect(merged.subtasks).toEqual([row('s1', true, 'c1'), row('s2', true, 'c2'), row('s3', true, 'c3')])
      expect(merged.pendingSync).toBeUndefined()
    })

    it('a reopen seen on a list whose completed read failed still ticks the rows it lacks; the next full list keeps them', () => {
      store.setTasks([doneTask()])
      store.mergeTasks('todoist', [makeTask('p', 'todoist')], { fetchStartedAt: T0, closesSubtasksWithTask: true, doneTasksPartial: true })
      expect(store.task('p')!.subtasks).toEqual([row('s1', true, 'c1'), row('s2', true, 'c2'), row('s3', true, 'c3')])
      // The next full fetch is no reopen any more: ticked rows it lacks stay (Todoist lists only today's completed items)
      store.mergeTasks('todoist', [makeTask('p', 'todoist')], { fetchStartedAt: T0, closesSubtasksWithTask: true })
      expect(store.task('p')!.subtasks).toEqual([row('s1', true, 'c1'), row('s2', true, 'c2'), row('s3', true, 'c3')])
    })

    it('without the flag an open row the list lacks goes, as before', () => {
      store.setTasks([doneTask()])
      store.mergeTasks('todoist', [makeTask('p', 'todoist', { subtasks: listed(row('x', true, 'c1', 'Schritt s1')) })], { fetchStartedAt: T0 })
      expect(store.task('p')!.subtasks?.map((entry) => entry.id)).toEqual(['s1', 's2'])
    })

    it('a task the source still holds done keeps its list as it is', () => {
      store.setTasks([doneTask()])
      store.mergeTasks('todoist', [makeTask('p', 'todoist', { status: TaskStatus.Done, subtasks: listed(row('x', true, 'c1')) })], { fetchStartedAt: T0, closesSubtasksWithTask: true })
      expect(store.task('p')!.subtasks).toEqual(held)
    })

    it('an open task: an open row the list lacks goes, as before', () => {
      store.setTasks([makeTask('p', 'todoist', { subtasks: held })])
      store.mergeTasks('todoist', [makeTask('p', 'todoist', { subtasks: listed(row('x', false, 'c1', 'Schritt s1')) })], { fetchStartedAt: T0, closesSubtasksWithTask: true })
      expect(store.task('p')!.subtasks?.map((entry) => entry.id)).toEqual(['s1', 's2'])
    })
  })

  describe('the request id of a sub task create (#952)', () => {
    it('is made once per row and kept on the marker until the create resolved', () => {
      store.setTasks([makeTask('p', 'todoist')])
      store.holdSubtasks('p')
      const first = store.subtaskRequestId('p', 'a')
      expect(first).toMatch(/^sub_/)
      expect(store.subtaskRequestId('p', 'a')).toBe(first)
      const other = store.subtaskRequestId('p', 'b')
      expect(other).not.toBe(first)
      expect(store.task('p')!.pendingSync?.subtaskRequests).toEqual({ a: first, b: other })

      store.task('p')!.subtasks = [row('a'), row('b')]
      store.noteSubtaskWrite('p', { kind: 'add', row: row('a'), order: 1 }, { externalId: 'c1' })
      expect(store.task('p')!.pendingSync?.subtaskRequests).toEqual({ b: other })
      store.noteSubtaskWrite('p', { kind: 'add', row: row('b'), order: 2 }, { externalId: 'c2' })
      expect(store.task('p')!.pendingSync?.subtaskRequests).toBeUndefined()
      // A later create of the same row is a new attempt
      expect(store.subtaskRequestId('p', 'a')).not.toBe(first)
    })

    it('goes with the marker', () => {
      store.setTasks([makeTask('p', 'todoist')])
      const revision = store.holdSubtasks('p')
      store.subtaskRequestId('p', 'a')
      store.clearPendingSync('p', revision)
      expect(store.task('p')!.pendingSync).toBeUndefined()
      store.holdSubtasks('p')
      expect(store.task('p')!.pendingSync?.subtaskRequests).toBeUndefined()
    })

    it('a refused create drops only its own id, so the next attempt of that row is a new one (#1028)', () => {
      store.setTasks([makeTask('p', 'todoist')])
      store.holdSubtasks('p')
      const first = store.subtaskRequestId('p', 'a')
      const other = store.subtaskRequestId('p', 'b')
      store.dropSubtaskRequest('p', 'a')
      expect(store.task('p')!.pendingSync?.subtaskRequests).toEqual({ b: other })
      expect(store.subtaskRequestId('p', 'a')).not.toBe(first)
      store.dropSubtaskRequest('p', 'a')
      store.dropSubtaskRequest('p', 'b')
      expect(store.task('p')!.pendingSync?.subtaskRequests).toBeUndefined()
      // Repeated, unknown row, unknown task, task without a marker: nothing happens
      store.dropSubtaskRequest('p', 'b')
      store.dropSubtaskRequest('p', 'zz')
      store.dropSubtaskRequest('nope', 'a')
      store.setTasks([makeTask('q', 'todoist')])
      store.dropSubtaskRequest('q', 'a')
      expect(store.task('q')!.pendingSync).toBeUndefined()
    })

    it('a task without a marker or an unknown task gets an id that is not stored', () => {
      store.setTasks([makeTask('p', 'todoist')])
      expect(store.subtaskRequestId('p', 'a')).toMatch(/^sub_/)
      expect(store.task('p')!.pendingSync).toBeUndefined()
      expect(store.subtaskRequestId('nope', 'a')).toMatch(/^sub_/)
    })
  })

  describe('the marker\'s record', () => {
    it('holdSubtasks notes the rows the source holds once; a later call keeps the first record', () => {
      store.setTasks([makeTask('p', 'todoist', { subtasks: [...held, row('typed')] })])
      store.holdSubtasks('p')
      expect(store.task('p')!.pendingSync?.subtasksHeld).toEqual(held)
      store.task('p')!.subtasks = [row('s1', true, 'c1')]
      store.holdSubtasks('p')
      expect(store.task('p')!.pendingSync?.subtasksHeld).toEqual(held)
    })

    it('holdSubtasks does nothing for a Local task', () => {
      store.setTasks([makeTask('l', 'local', { subtasks: [row('a')] })])
      expect(store.holdSubtasks('l')).toBe(0)
      expect(store.task('l')!.pendingSync).toBeUndefined()
    })

    it('a create stamps the row and joins the record; a row deleted meanwhile is still recorded, so it is removed next', () => {
      store.setTasks([makeTask('p', 'todoist')])
      store.holdSubtasks('p')
      const kept = row('k')
      const gone = row('g')
      store.task('p')!.subtasks = [kept]
      store.noteSubtaskWrite('p', { kind: 'add', row: kept, order: 1 }, { externalId: 'c1' })
      store.noteSubtaskWrite('p', { kind: 'add', row: gone, order: 2 }, { externalId: 'c2' })
      expect(store.task('p')!.subtasks).toEqual([row('k', false, 'c1')])
      expect(store.task('p')!.pendingSync?.subtasksHeld?.map((entry) => entry.externalId)).toEqual(['c1', 'c2'])
    })

    it('`gone` drops a row from the record without touching the list', () => {
      store.setTasks([makeTask('p', 'todoist', { subtasks: held })])
      store.holdSubtasks('p')
      store.noteSubtaskWrite('p', { kind: 'done', externalId: 'c1', done: true }, { gone: 'c1' })
      expect(store.task('p')!.pendingSync?.subtasksHeld?.map((entry) => entry.externalId)).toEqual(['c2', 'c3'])
      expect(store.task('p')!.subtasks).toEqual(held)
    })
  })
})
