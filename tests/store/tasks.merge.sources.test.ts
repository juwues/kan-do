// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useTasksStore } from '~/store/tasks'
import type { Task } from '~/types/task'
import { TaskStatus } from '~/types/taskStatus'
import { mapHelpers } from '~/utils/mapHelpers'
import { usePropertyOptionsStore } from '~/store/propertyOptions'
import { useBoardStore } from '~/store/board'

vi.mock('~/store/taskStatistics', () => ({
  useTaskStatisticsStore: () => ({ syncExistingDoneTasks: vi.fn(), updateTaskRecord: vi.fn() }),
}))

function makeTask(overrides: Partial<Task> & Pick<Task, 'id'>): Task {
  const source = overrides.source ?? 'notion'
  return {
    title: overrides.id,
    notes: null,
    status: TaskStatus.Open,
    priority: 1,
    activity: null,
    timeBoxSeconds: null,
    timeSpentSeconds: 0,
    topic: null,
    topicColorCode: null,
    timerId: null,
    source,
    externalId: source === 'local' ? null : overrides.id,
    ...overrides,
  }
}

describe('tasks store: mergeTasks(source, fetched) (#326)', () => {
  let store: ReturnType<typeof useTasksStore>

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useTasksStore()
  })

  it('replaces only the tasks of that source and leaves the others untouched', () => {
    const local = makeTask({ id: 'local-1', source: 'local', title: 'mine' })
    store.setTasks([local, makeTask({ id: 'n1' }), makeTask({ id: 'n2' })])

    store.mergeTasks('notion', [makeTask({ id: 'n1', title: 'renamed' })])

    expect(store.tasks.map(t => t.id).sort()).toEqual(['local-1', 'n1'])
    expect(store.task('local-1')).toEqual(local)
    expect(store.task('n1')?.title).toBe('renamed')
    expect(store.task('n2')).toBeNull()
  })

  it('replaceOthers drops the other sources, but a Local task whose id is a fetched externalId is that task', () => {
    store.setTasks([
      makeTask({ id: 'page-1', source: 'local', timeSpentSeconds: 600 }), // a Notion task turned Local by a mode switch
      makeTask({ id: 'local_born', source: 'local' }),
    ])

    store.mergeTasks('notion', [makeTask({ id: 'page-1' }), makeTask({ id: 'page-2' })], { replaceOthers: true })

    expect(store.tasks.map(t => [t.id, t.source, t.externalId])).toEqual([
      ['page-1', 'notion', 'page-1'],
      ['page-2', 'notion', 'page-2'],
    ])
    expect(store.task('page-1')?.timeSpentSeconds).toBe(600)
  })

  it('without replaceOthers a Local task with the same id as a fetched externalId is not adopted', () => {
    store.setTasks([makeTask({ id: 'page-1', source: 'local' })])

    store.mergeTasks('notion', [makeTask({ id: 'page-1' })])

    expect(store.tasks).toHaveLength(2)
    expect(store.tasks.filter(t => t.source === 'local').map(t => t.id)).toEqual(['page-1'])
    expect(store.tasks.find(t => t.source === 'notion')?.id).not.toBe('page-1')
  })

  it('does not touch other sources when the fetch comes back empty', () => {
    store.setTasks([makeTask({ id: 'l', source: 'local' }), makeTask({ id: 'n1' })])
    store.mergeTasks('notion', [])
    expect(store.tasks.map(t => t.id)).toEqual(['l'])
  })

  it('matches existing tasks by (source, externalId) and keeps the app-level id', () => {
    store.setTasks([makeTask({ id: 'app-id', externalId: 'page-9', timerId: 7, timeSpentSeconds: 600 })])

    store.mergeTasks('notion', [makeTask({ id: 'page-9', externalId: 'page-9', title: 'from notion', timeSpentSeconds: 100 })])

    expect(store.tasks).toHaveLength(1)
    const merged = store.task('app-id')!
    expect(merged.title).toBe('from notion')
    expect(merged.externalId).toBe('page-9')
    expect(merged.timerId).toBe(7)
    expect(merged.timeSpentSeconds).toBe(600)
  })

  it('does not match a task of another source that has the same externalId', () => {
    store.setTasks([makeTask({ id: 'shared', source: 'todoist', externalId: 'shared', title: 'todoist one' })])

    store.mergeTasks('notion', [makeTask({ id: 'shared', externalId: 'shared', title: 'notion one' })])

    expect(store.tasks).toHaveLength(2)
    expect(store.tasks.find(t => t.source === 'todoist')?.title).toBe('todoist one')
    const notion = store.tasks.find(t => t.source === 'notion')!
    expect(notion.title).toBe('notion one')
    expect(notion.externalId).toBe('shared')
    expect(notion.id).not.toBe('shared') // the id is taken by the Todoist task
  })

  it('gives a new external task id = externalId, or a generated id when that id is taken', () => {
    store.setTasks([makeTask({ id: 'taken', source: 'local' })])

    store.mergeTasks('notion', [
      makeTask({ id: 'fresh', externalId: 'fresh' }),
      makeTask({ id: 'taken', externalId: 'taken' }),
    ])

    const fresh = store.tasks.find(t => t.externalId === 'fresh')!
    const collided = store.tasks.find(t => t.source === 'notion' && t.externalId === 'taken')!
    expect(fresh.id).toBe('fresh')
    expect(collided.id).not.toBe('taken')
    expect(store.tasks.filter(t => t.id === 'taken')).toHaveLength(1)
    expect(new Set(store.tasks.map(t => t.id)).size).toBe(store.tasks.length)
  })

  it('honours deletedTaskIds, also when the fetched task maps to a deleted app id', () => {
    store.setTasks([makeTask({ id: 'app-id', externalId: 'page-1' }), makeTask({ id: 'other' })])
    store.removeTask('app-id')

    store.mergeTasks('notion', [makeTask({ id: 'page-1', externalId: 'page-1' }), makeTask({ id: 'other' })])

    expect(store.task('app-id')).toBeNull()
    expect(store.tasks.map(t => t.id)).toEqual(['other'])
  })

  it('keeps local time tracking as pending when the local value is higher', () => {
    store.setTasks([makeTask({ id: 'n1', timeSpentSeconds: 500 })])
    store.mergeTasks('notion', [makeTask({ id: 'n1', timeSpentSeconds: 300 })])
    expect(store.task('n1')!.timeSpentSeconds).toBe(500)
    expect(mapHelpers.get(store.pendingTimeUpdates, 'n1')?.timeSpentSeconds).toBe(500)
  })

  describe('a source that holds time rounded to its unit (#322, #323)', () => {
    // What Notion holds for a local total: hours keep 2 decimals (36 s steps), minutes 2 decimals (0.6 s steps)
    const hours = (seconds: number) => (Math.round((seconds / 3600) * 100) / 100) * 3600
    const minutes = (seconds: number) => (Math.round((seconds / 60) * 100) / 100) * 60

    it.each([
      ['hours', hours, 125, 108],
      ['minutes', minutes, 125, 2.08 * 60],
    ] as const)('%s: a fetched value that is the local total as the source holds it keeps the local seconds and queues no push', (_unit, heldTime, local, held) => {
      store.setTasks([makeTask({ id: 'n1', timeSpentSeconds: local })])
      store.mergeTasks('notion', [makeTask({ id: 'n1', timeSpentSeconds: held })], { heldTime })
      expect(store.task('n1')!.timeSpentSeconds).toBe(local)
      expect(mapHelpers.get(store.pendingTimeUpdates, 'n1')).toBeUndefined()
      // and again, as every sync does
      store.mergeTasks('notion', [makeTask({ id: 'n1', timeSpentSeconds: held })], { heldTime })
      expect(store.task('n1')!.timeSpentSeconds).toBe(local)
      expect(mapHelpers.get(store.pendingTimeUpdates, 'n1')).toBeUndefined()
    })

    it('without the hook the rounded value is lower than the local total and queues a push (the loop this prevents)', () => {
      store.setTasks([makeTask({ id: 'n1', timeSpentSeconds: 125 })])
      store.mergeTasks('notion', [makeTask({ id: 'n1', timeSpentSeconds: 108 })])
      expect(mapHelpers.get(store.pendingTimeUpdates, 'n1')?.timeSpentSeconds).toBe(125)
    })

    it('a rounding that went up does not raise the local total either (100 s is held as 108 s)', () => {
      store.setTasks([makeTask({ id: 'n1', timeSpentSeconds: 100 })])
      store.mergeTasks('notion', [makeTask({ id: 'n1', timeSpentSeconds: 108 })], { heldTime: hours })
      expect(store.task('n1')!.timeSpentSeconds).toBe(100)
      expect(mapHelpers.get(store.pendingTimeUpdates, 'n1')).toBeUndefined()
    })

    it('a genuinely different fetched value still takes the old rules: higher wins, lower queues a push', () => {
      store.setTasks([makeTask({ id: 'n1', timeSpentSeconds: 125 })])
      store.mergeTasks('notion', [makeTask({ id: 'n1', timeSpentSeconds: 3600 })], { heldTime: hours })
      expect(store.task('n1')!.timeSpentSeconds).toBe(3600)
      expect(mapHelpers.get(store.pendingTimeUpdates, 'n1')).toBeUndefined()

      store.setTasks([makeTask({ id: 'n2', timeSpentSeconds: 500 })])
      store.mergeTasks('notion', [makeTask({ id: 'n2', timeSpentSeconds: 300 })], { heldTime: hours })
      expect(store.task('n2')!.timeSpentSeconds).toBe(500)
      expect(mapHelpers.get(store.pendingTimeUpdates, 'n2')?.timeSpentSeconds).toBe(500)
    })

    it('unpushed time on top of the held total is still pushed', () => {
      store.setTasks([makeTask({ id: 'n1', timeSpentSeconds: 125 + 600 })])
      store.mergeTasks('notion', [makeTask({ id: 'n1', timeSpentSeconds: 108 })], { heldTime: hours })
      expect(store.task('n1')!.timeSpentSeconds).toBe(725)
      expect(mapHelpers.get(store.pendingTimeUpdates, 'n1')?.timeSpentSeconds).toBe(725)
    })
  })

  describe('a source that takes no time write (a Notion select time property, #331)', () => {
    it('local time above the fetched value queues no push, however often it is fetched', () => {
      store.setTasks([makeTask({ id: 'n1', timeSpentSeconds: 5400 })])
      for (let sync = 0; sync < 3; sync++) {
        store.mergeTasks('notion', [makeTask({ id: 'n1', timeSpentSeconds: 1800 })], { timeWritable: false })
        expect(store.task('n1')!.timeSpentSeconds).toBe(5400)
        expect(mapHelpers.get(store.pendingTimeUpdates, 'n1')).toBeUndefined()
      }
    })

    it('a fetched value above the local one is still taken', () => {
      store.setTasks([makeTask({ id: 'n1', timeSpentSeconds: 600 })])
      store.mergeTasks('notion', [makeTask({ id: 'n1', timeSpentSeconds: 1800 })], { timeWritable: false })
      expect(store.task('n1')!.timeSpentSeconds).toBe(1800)
    })

    it('the default (and an explicit true) still queues the push', () => {
      store.setTasks([makeTask({ id: 'n1', timeSpentSeconds: 5400 })])
      store.mergeTasks('notion', [makeTask({ id: 'n1', timeSpentSeconds: 1800 })], { timeWritable: true })
      expect(mapHelpers.get(store.pendingTimeUpdates, 'n1')?.timeSpentSeconds).toBe(5400)
    })
  })

  it('stamps the merge source on fetched tasks that lack an externalId', () => {
    store.mergeTasks('notion', [{ ...makeTask({ id: 'n1' }), externalId: null }])
    expect(store.task('n1')).toMatchObject({ source: 'notion', externalId: 'n1' })
  })
})

describe('one topic vocabulary across sources (#321)', () => {
  it('after a Notion merge the topic suggestions still offer the Local names next to the Notion ones', () => {
    setActivePinia(createPinia())
    const store = useTasksStore()
    store.setTasks([makeTask({ id: 'l1', source: 'local', topic: 'Garten' })])
    store.mergeTasks('notion', [makeTask({ id: 'n1', topic: 'Büro' })])
    expect(usePropertyOptionsStore().getTopicOptions).toEqual(['Büro', 'Garten'])
  })
})


// #994: a Todoist list whose read of today's completed tasks failed (`doneTasksPartial`) lacks every task completed
// today. A held Done card it lacks is not gone at the source: it stays as it is until a complete list decides
describe('mergeTasks with a partial done list (#994)', () => {
  let store: ReturnType<typeof useTasksStore>
  const done = (id: string, overrides: Partial<Task> = {}) =>
    makeTask({ id, source: 'todoist', status: TaskStatus.Done, timeSpentSeconds: 600, ...overrides })

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useTasksStore()
  })

  it('keeps a held Done card the partial list lacks, unchanged', () => {
    const card = done('d1')
    store.setTasks([card, makeTask({ id: 'o1', source: 'todoist' })])
    store.mergeTasks('todoist', [makeTask({ id: 'o1', source: 'todoist' })], { doneTasksPartial: true })
    expect(store.task('d1')).toEqual(card)
    expect(store.task('d1')!.pendingSync).toBeUndefined()
  })

  it('keeps it through partial lists in a row, and the next complete list without it drops it', () => {
    store.setTasks([done('d1')])
    store.mergeTasks('todoist', [], { doneTasksPartial: true })
    store.mergeTasks('todoist', [], { doneTasksPartial: true })
    store.mergeTasks('todoist', [], { doneTasksPartial: true })
    expect(store.task('d1')?.status).toBe(TaskStatus.Done)
    store.mergeTasks('todoist', [], { doneTasksPartial: false })
    expect(store.task('d1')).toBeNull()
  })

  it('a complete list after a partial one keeps the card it lists', () => {
    store.setTasks([done('d1')])
    store.mergeTasks('todoist', [], { doneTasksPartial: true })
    store.mergeTasks('todoist', [done('d1')], { doneTasksPartial: false })
    expect(store.task('d1')?.status).toBe(TaskStatus.Done)
  })

  it('a complete list drops a Done card it lacks, as before', () => {
    store.setTasks([done('d1')])
    store.mergeTasks('todoist', [])
    expect(store.task('d1')).toBeNull()
  })
})

// #999: the partial list also lacks an open card the user ticked off at Todoist today (it is in neither part), and a
// card reopened in kan-do whose reopen still waits. Every held card it lacks stays as it is, whatever its status, for as
// long as the lists stay partial (D1); the first complete list decides: Erledigt when it lists the card done, gone when not
describe('mergeTasks with a partial done list keeps the open cards it lacks (#999)', () => {
  let store: ReturnType<typeof useTasksStore>
  // A held card's `id` is kan-do's own; the list names it by its Todoist id
  const held = (id: string, overrides: Partial<Task> = {}) =>
    makeTask({ id, externalId: `td-${id}`, source: 'todoist', timeBoxSeconds: 1800, timeSpentSeconds: 900, ...overrides })
  const listed = (id: string, overrides: Partial<Task> = {}) =>
    makeTask({ id: `td-${id}`, externalId: `td-${id}`, source: 'todoist', ...overrides })
  const todoist = { holdsOnlyOpenDone: true, startsNotPlanned: true, closesSubtasksWithTask: true }
  const order = (status: TaskStatus) => useBoardStore().columns.find(column => column.taskStatus === status)?.taskOrder

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useTasksStore()
  })

  it('keeps an Offen, Jetzt and Wartet card the partial list lacks, unchanged and in place', () => {
    const cards = [
      held('o1'), held('o2'), held('j1', { status: TaskStatus.Progress }), held('w1', { status: TaskStatus.Waiting }),
    ]
    store.setTasks(cards)
    useBoardStore().reconcileColumnsWithTasks(store.tasks)
    store.mergeTasks('todoist', [listed('o2')], { ...todoist, doneTasksPartial: true })
    for (const card of cards.filter(card => card.id !== 'o2')) expect(store.task(card.id)).toEqual(card)
    expect(order(TaskStatus.Open)).toEqual(['o1', 'o2'])
    expect(order(TaskStatus.Progress)).toEqual(['j1'])
    expect(order(TaskStatus.Waiting)).toEqual(['w1'])
  })

  it('keeps it through partial lists in a row', () => {
    const card = held('j1', { status: TaskStatus.Progress })
    store.setTasks([card])
    for (let fetch = 0; fetch < 4; fetch++) store.mergeTasks('todoist', [], { ...todoist, doneTasksPartial: true })
    expect(store.task('j1')).toEqual(card)
  })

  it('the next complete list that lists it done shows the same card in Erledigt, with its time', () => {
    store.setTasks([held('j1', { status: TaskStatus.Progress })])
    store.mergeTasks('todoist', [], { ...todoist, doneTasksPartial: true })
    store.mergeTasks('todoist', [listed('j1', { status: TaskStatus.Done })], { ...todoist, doneTasksPartial: false })
    expect(store.task('j1')).toMatchObject({ id: 'j1', status: TaskStatus.Done, timeSpentSeconds: 900 })
    expect(store.tasks.filter(task => task.externalId === 'td-j1')).toHaveLength(1)
  })

  it('the next complete list that lacks it drops it (deleted at Todoist)', () => {
    store.setTasks([held('o1'), held('w1', { status: TaskStatus.Waiting })])
    store.mergeTasks('todoist', [], { ...todoist, doneTasksPartial: true })
    store.mergeTasks('todoist', [], { ...todoist, doneTasksPartial: false })
    expect(store.task('o1')).toBeNull()
    expect(store.task('w1')).toBeNull()
  })

  it('keeps a card reopened in kan-do whose reopen push still waits', () => {
    const reopened = held('r1', { pendingSync: { since: 1, attempts: 1, lastError: 'offline' } })
    store.setTasks([reopened])
    store.mergeTasks('todoist', [], { ...todoist, doneTasksPartial: true })
    expect(store.task('r1')).toEqual(reopened)
  })

  it('keeps a not-planned task the partial list lacks, still not planned', () => {
    const later = held('n1', { sourceNotPlanned: 'Todoist' })
    store.setTasks([later])
    store.mergeTasks('todoist', [], { ...todoist, doneTasksPartial: true })
    expect(store.task('n1')).toEqual(later)
  })

  it('a confirmed sync question drops what the partial list lacks, open or Done, so it is not asked again', () => {
    store.setTasks([held('o1'), held('j1', { status: TaskStatus.Progress }), held('d1', { status: TaskStatus.Done }), held('o2')])
    store.mergeTasks('todoist', [listed('o2')], { ...todoist, doneTasksPartial: true, confirmedDrop: true })
    expect(store.tasks.map(task => task.id)).toEqual(['o2'])
  })

  it('an open card the partial list names as another task\'s sub task row is not kept beside the row', () => {
    store.setTasks([held('p1'), held('c1')])
    const parent = listed('p1', { subtasks: [{ id: 'td-c1', title: 'c1', done: false, externalId: 'td-c1' }] })
    store.mergeTasks('todoist', [parent], { ...todoist, doneTasksPartial: true })
    expect(store.task('c1')).toBeNull()
    expect(store.task('p1')?.subtasks?.map(row => row.externalId)).toEqual(['td-c1'])
  })

  it('a complete list still drops an open card it lacks', () => {
    store.setTasks([held('o1'), held('j1', { status: TaskStatus.Progress })])
    store.mergeTasks('todoist', [], { ...todoist, doneTasksPartial: false })
    expect(store.task('o1')).toBeNull()
    expect(store.task('j1')).toBeNull()
  })
})
