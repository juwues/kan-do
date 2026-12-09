// @vitest-environment node
/**
 * #949 D5 (#990 review round 2): a card that a fetch now lists as a row of another task (Notion sub-items switched on in
 * the settings with a relation the board's question did not offer) leaves the board; a Jetzt card's running timer stops
 * first and its time is pushed as on any stop, and the push keeps the card for that merge. Cards the list still holds as
 * tasks, and cards not in Jetzt, are left alone.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { TaskStatus } from '~/types/taskStatus'
import type { Task } from '~/types/task'

vi.mock('~/composables/useErrorHandler', () => ({
  useErrorHandler: () => ({ handleError: vi.fn(), handleSuccess: vi.fn() }),
}))
vi.mock('~/store/taskStatistics', () => ({
  useTaskStatisticsStore: () => ({ recordTaskCompletion: vi.fn(), syncExistingDoneTasks: vi.fn(), removeTaskRecord: vi.fn() }),
}))
vi.mock('~/composables/useNotionDataSource', () => ({
  useNotionDataSource: () => ({ ensureDataSourceConfigured: vi.fn().mockResolvedValue(true) }),
}))
const fetchNotion = vi.fn<() => Promise<Task[]>>()
let offBoard: string[] = []
vi.mock('~/composables/useNotionIntegration', () => ({
  useNotionIntegration: () => ({
    isConfigured: { value: true },
    createInstance: () => ({ fetchActiveBoardTasks: fetchNotion, listReadInParts: false, subItemsOffBoard: offBoard, heldTimeSeconds: (seconds: number) => seconds, timeIsWritable: () => Promise.resolve(true) }),
  }),
}))
vi.mock('~/store/notionConfig', () => ({
  useNotionConfigStore: () => ({ isConfigured: true, hasDataSourceSelected: true, setNotPlannedLimited: () => {}, config: { token: 't', statusMapping: { archive: null } } }),
}))
const stopTaskTimer = vi.fn<(taskId: string) => boolean>()
vi.mock('~/composables/useTaskTimerDriver', () => ({ stopTaskTimer: (id: string) => stopTaskTimer(id) }))
const pushing = new Set<string>()
const syncTaskToIntegration = vi.fn<(task: Task) => Promise<void>>()
vi.mock('~/composables/useTaskSync', () => ({
  useTaskSync: () => ({ syncTaskToIntegration, syncPendingChanges: vi.fn().mockResolvedValue(undefined), isPushing: (id: string) => pushing.has(id) }),
}))

/* eslint-disable import/first -- order-sensitive: mocks must be registered before the SUT is imported */
import { useIntegrationManager } from '~/composables/useIntegrationManager'
import { resetSyncValidation } from '~/composables/useSyncValidation'
import { useBoardStore } from '~/store/board'
import { useTasksStore } from '~/store/tasks'
import { setSourceSubtasks } from '~/lib/taskSources'
/* eslint-enable import/first */

function task(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id, source: 'notion', externalId: id, title: `Task ${id}`, status: TaskStatus.Open, activity: null,
    topic: null, topicColorCode: null, priority: 1, notes: null, timeBoxSeconds: null, timeSpentSeconds: 0, timerId: null,
    ...overrides,
  }
}

describe('useIntegrationManager: a card the fetch lists as a row (#949 D5)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetSyncValidation()
    vi.clearAllMocks()
    pushing.clear()
    offBoard = []
    setSourceSubtasks('notion', true)
    useBoardStore().setSources({ connected: ['notion'], default: 'notion' })
    stopTaskTimer.mockImplementation((id) => {
      const tasks = useTasksStore()
      if (tasks.task(id)?.timerId == null) return false
      tasks.updateTask(id, { timerId: null })
      return true
    })
    syncTaskToIntegration.mockImplementation(async (pushed) => { pushing.add(pushed.id) })
  })
  afterEach(() => setSourceSubtasks('notion', false))

  it('stops the running Jetzt timer of a card that became a row and pushes its time; the push keeps it for this merge', async () => {
    const tasks = useTasksStore()
    tasks.setTasks([
      task('p'),
      task('c1', { status: TaskStatus.Progress, timerId: 7 as unknown as Task['timerId'], timeSpentSeconds: 600 }),
      task('c2'),
    ])
    fetchNotion.mockResolvedValue([task('p', { subtasks: [
      { id: 'notion_c1', title: 'Task c1', done: false, externalId: 'c1' },
      { id: 'notion_c2', title: 'Task c2', done: false, externalId: 'c2' },
    ] })])
    await useIntegrationManager().fetchTasks()
    expect(stopTaskTimer).toHaveBeenCalledWith('c1')
    expect(syncTaskToIntegration).toHaveBeenCalledTimes(1)
    expect(syncTaskToIntegration.mock.calls[0]![0]).toMatchObject({ id: 'c1', timerId: null, timeSpentSeconds: 600 })
    expect(tasks.task('c1')).not.toBeNull()
    expect(tasks.task('c2')).toBeNull()
  })

  it('a Jetzt card the list holds as a row of a parent off the board (#1073: an archived parent) stops and pushes its time too', async () => {
    const tasks = useTasksStore()
    tasks.setTasks([task('b1', { status: TaskStatus.Progress, timerId: 7 as unknown as Task['timerId'], timeSpentSeconds: 300 }), task('top')])
    offBoard = ['b1']
    fetchNotion.mockResolvedValue([task('top')])
    await useIntegrationManager().fetchTasks()
    expect(stopTaskTimer).toHaveBeenCalledWith('b1')
    expect(syncTaskToIntegration.mock.calls[0]![0]).toMatchObject({ id: 'b1', timerId: null, timeSpentSeconds: 300 })
    expect(tasks.task('b1')).not.toBeNull()
  })

  it('leaves a Jetzt card the list still holds as a task, and one no parent lists, alone', async () => {
    const tasks = useTasksStore()
    tasks.setTasks([
      task('p', { status: TaskStatus.Progress, timerId: 7 as unknown as Task['timerId'] }),
      task('c1'),
    ])
    fetchNotion.mockResolvedValue([
      task('p', { status: TaskStatus.Progress, subtasks: [{ id: 'notion_c1', title: 'Task c1', done: false, externalId: 'c1' }] }),
    ])
    await useIntegrationManager().fetchTasks()
    expect(stopTaskTimer).not.toHaveBeenCalled()
    expect(syncTaskToIntegration).not.toHaveBeenCalled()
  })
})
