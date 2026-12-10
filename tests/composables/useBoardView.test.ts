// @vitest-environment node
/**
 * The read and write side of the board's view (#1131): what stays visible under several topics and priorities, what the
 * chips count, that each place keeps its own view and that the link writes both. Real Pinia stores.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { TaskStatus } from '~/types/taskStatus'
import type { Task } from '~/types/task'
import { useTasksStore } from '~/store/tasks'
import { useBoardStore } from '~/store/board'
import { passesFilter, useBoardView } from '~/composables/useBoardView'
import { useBoardFocus } from '~/composables/useBoardFocus'
import { useBoardGrouping } from '~/composables/useBoardGrouping'
import { sourceOf } from '../helpers/taskSource'
import { setCurrentBoardPath } from '~/lib/boardPlace'

const makeTask = (id: string, status: TaskStatus, topic: string | null, extra: Partial<Task> = {}): Task => ({
  id, ...sourceOf(id),
  title: id,
  status,
  activity: null,
  topic,
  topicColorCode: null,
  priority: 0,
  notes: null,
  timeSpentSeconds: 0,
  timeBoxSeconds: null,
  timerId: null,
  ...extra,
})

describe('passesFilter', () => {
  const none = { topics: [], priorities: [] }
  it('without filters every card passes', () => {
    expect(passesFilter(makeTask('a', TaskStatus.Open, null), none)).toBe(true)
  })
  it('any picked topic, any picked level, both must match; a card without a topic is hidden by a topic filter', () => {
    const filter = { topics: ['A', 'B'], priorities: [3] }
    expect(passesFilter(makeTask('a', TaskStatus.Open, 'A', { priority: 3 }), filter)).toBe(true)
    expect(passesFilter(makeTask('b', TaskStatus.Open, 'B', { priority: 4 }), filter)).toBe(true) // the former 4 reads as High
    expect(passesFilter(makeTask('c', TaskStatus.Open, 'A', { priority: 2 }), filter)).toBe(false)
    expect(passesFilter(makeTask('d', TaskStatus.Open, null, { priority: 3 }), filter)).toBe(false)
  })
  it('a Jetzt card is never hidden', () => {
    expect(passesFilter(makeTask('run', TaskStatus.Progress, 'Z', { priority: 1 }), { topics: ['A'], priorities: [3] })).toBe(true)
  })
})

describe('useBoardView', () => {
  let tasksStore: ReturnType<typeof useTasksStore>
  let boardStore: ReturnType<typeof useBoardStore>

  beforeEach(() => {
    setActivePinia(createPinia())
    tasksStore = useTasksStore()
    boardStore = useBoardStore()
    const now = new Date()
    ;[
      makeTask('o1', TaskStatus.Open, 'Baustelle', { priority: 3 }),
      makeTask('o2', TaskStatus.Open, 'Baustelle', { priority: 1 }),
      makeTask('o3', TaskStatus.Open, 'Büro', { priority: 3 }),
      makeTask('o4', TaskStatus.Open, null),
      makeTask('w1', TaskStatus.Waiting, 'Büro'),
      makeTask('d1', TaskStatus.Done, 'Baustelle', { completedAt: now }),
      makeTask('run', TaskStatus.Progress, 'Garten'),
    ].forEach(task => tasksStore.addTask(task))
    boardStore.reconcileColumnsWithTasks(tasksStore.tasks)
  })

  afterEach(() => setCurrentBoardPath('/tasks'))

  it('counts the topics and levels of what the place shows, Jetzt left out', () => {
    const view = useBoardView()
    expect(view.topicChoices.value).toEqual([{ topic: 'Baustelle', count: 3 }, { topic: 'Büro', count: 2 }])
    expect(view.priorityChoices.value).toEqual([{ value: 3, count: 2 }, { value: 2, count: 3 }, { value: 1, count: 1 }])
  })

  it('several topics and a level: within a property any, across properties all; hidden counts the rest', () => {
    const view = useBoardView()
    view.toggleTopic('Baustelle')
    view.toggleTopic('Büro')
    expect(view.applyFilter(tasksStore.tasksOpen).map(t => t.id)).toEqual(['o1', 'o2', 'o3'])
    view.togglePriority(3)
    expect(view.applyFilter(tasksStore.tasksOpen).map(t => t.id)).toEqual(['o1', 'o3'])
    expect(view.hiddenCount.value).toBe(4) // o2, o4, w1, d1
    expect(useBoardFocus().applyFocus(tasksStore.tasksProgress).map(t => t.id)).toEqual(['run'])
    view.toggleTopic('Büro')
    expect(view.filter.value.topics).toEqual(['Baustelle'])
    view.clearFilters()
    expect(view.filterCount.value).toBe(0)
    expect(view.changed.value).toBe(false)
  })

  it('each pill clears its own property: topics, then priorities, the other filter stays (round 2)', () => {
    const view = useBoardView()
    view.toggleTopic('Baustelle')
    view.togglePriority(3)
    view.clearTopics()
    expect(view.filter.value).toEqual({ topics: [], priorities: [3] })
    view.toggleTopic('Büro')
    view.clearPriorities()
    expect(view.filter.value).toEqual({ topics: ['Büro'], priorities: [] })
    view.clearTopics()
    expect(view.filterCount.value).toBe(0)
    expect(boardStore.viewOf('today').filterDay).toBeNull()
  })

  it('stacking as one choice: a key turns it on, Aus turns it off and keeps the key (round 2)', () => {
    const grouping = useBoardGrouping()
    grouping.setStacking('activity')
    expect(boardStore.viewOf('today').stack).toEqual({ enabled: true, key: 'activity' })
    grouping.setStacking(null)
    expect(boardStore.viewOf('today').stack).toEqual({ enabled: false, key: 'activity' })
    expect(grouping.groupingEnabled.value).toBe(false)
  })

  it('Heute and Alle keep their own view: a filter, stacking and lanes set on Alle leave Heute plain', () => {
    setCurrentBoardPath('/all')
    const view = useBoardView()
    view.toggleTopic('Büro')
    view.setLanes('priority')
    useBoardGrouping().setGroupingEnabled(true)
    expect(view.changed.value).toBe(true)
    expect(view.laneKey.value).toBe('priority')
    setCurrentBoardPath('/tasks')
    expect(view.filterCount.value).toBe(0)
    expect(view.laneKey.value).toBe('off')
    expect(useBoardGrouping().groupingEnabled.value).toBe(false)
    expect(view.changed.value).toBe(false)
    // A count Heute shows about "Alle" (the sentence in an empty Offen) applies Alle's filters, not Heute's
    expect(useBoardFocus().applyFocus(tasksStore.tasksOpen).map(t => t.id)).toEqual(['o1', 'o2', 'o3', 'o4'])
    expect(useBoardFocus().applyFocusOf('all', tasksStore.tasksOpen).map(t => t.id)).toEqual(['o3'])
  })

  it('while linked a change in either place shows in both; unlinking leaves both with the shared view', () => {
    const view = useBoardView()
    view.setLanes('topic')
    boardStore.setViewsLinked('today', true)
    setCurrentBoardPath('/all')
    expect(view.laneKey.value).toBe('topic')
    view.togglePriority(1)
    setCurrentBoardPath('/tasks')
    expect(view.filter.value.priorities).toEqual([1])
    view.unlink()
    view.setLanes('activity')
    setCurrentBoardPath('/all')
    expect(view.laneKey.value).toBe('topic')
    expect(view.filter.value.priorities).toEqual([1])
  })

  it('Speicherort lanes read as none while one storage location holds every task', () => {
    const view = useBoardView()
    expect(view.laneChoices.value).not.toContain('source')
    view.setLanes('source')
    expect(view.laneKey.value).toBe('off')
  })

  it('a picked topic nobody carries any more stays offered at 0 and empties the columns', () => {
    const view = useBoardView()
    view.toggleTopic('Weg')
    expect(view.topicChoices.value).toContainEqual({ topic: 'Weg', count: 0 })
    expect(view.applyFilter(tasksStore.tasksOpen)).toEqual([])
  })
})
