// @vitest-environment node
/**
 * #949: the board's answer to "Unterelemente als Teilaufgaben zeigen?" (`useNotionSubItems`). Yes stops a leaving
 * Jetzt card's timer through the normal stop and pushes its time (the only Notion write), turns every parent's preview
 * into its checklist and takes the sub-item cards off (one whose push still waits leaves once it went through, D5); no
 * stores `null` and changes nothing on the board. The leaving cards list every sub-item card of the connection, in
 * column order, and follow the board (stale case: a card moved or planned out before the answer).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Subtask, Task } from '~/types/task'
import { TaskStatus } from '~/types/taskStatus'
import type { NotionConfig } from '~/types/notion'

const toastAdd = vi.fn()
vi.stubGlobal('useToast', () => ({ add: toastAdd }))
vi.mock('~/store/taskStatistics', () => ({
  useTaskStatisticsStore: () => ({ syncExistingDoneTasks: vi.fn(), updateTaskRecord: vi.fn(), recordTaskCompletion: vi.fn(), removeTaskRecord: vi.fn() }),
}))
const stopTaskTimer = vi.fn<(taskId: string) => boolean>()
vi.mock('~/composables/useTaskTimerDriver', () => ({ stopTaskTimer: (id: string) => stopTaskTimer(id) }))
const syncTaskToIntegration = vi.fn<(task: Task) => Promise<unknown>>()
const createTask = vi.fn<(draft: Partial<Task>, source: string) => Promise<unknown>>()
const otherWrites = { editTask: vi.fn(), editSubtasks: vi.fn(), deleteTask: vi.fn() }
vi.mock('~/composables/useTaskSync', () => ({ useTaskSync: () => ({ syncTaskToIntegration, createTask, ...otherWrites }) }))

/* eslint-disable import/first -- order-sensitive: mocks must be registered before the SUT is imported */
import { useNotionSubItems } from '~/composables/useNotionSubItems'
import { useTasksStore } from '~/store/tasks'
import { useNotionConfigStore } from '~/store/notionConfig'
import { setSourceSubtasks } from '~/lib/taskSources'
/* eslint-enable import/first */

const row = (externalId: string, done = false): Subtask => ({ id: `notion_${externalId}`, title: `Schritt ${externalId}`, done, externalId })

function makeTask(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id, source: 'notion', externalId: id, title: `Task ${id}`, status: TaskStatus.Open, activity: null,
    topic: null, topicColorCode: null, priority: 1, notes: null, timeBoxSeconds: null, timeSpentSeconds: 0, timerId: null,
    ...overrides,
  }
}

const config = (): NotionConfig => ({
  token: 't', databaseId: 'db', dataSourceId: 'ds', dataSourceName: null,
  propertyMapping: { title: 'Name', status: 'Status' },
  statusMapping: { today: 'Heute', doing: 'Doing', done: 'Erledigt' },
} as unknown as NotionConfig)

describe('useNotionSubItems (#949)', () => {
  let tasks: ReturnType<typeof useTasksStore>
  let notion: ReturnType<typeof useNotionConfigStore>

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    tasks = useTasksStore()
    notion = useNotionConfigStore()
    notion.setConfig(config())
    notion.setSubItemRelation('Unterelement')
    tasks.setTasks([
      makeTask('p', { sourceSubItems: [row('c1'), row('c2'), row('c3', true)] }),
      makeTask('q', { sourceSubItems: [row('d1')] }),
      makeTask('c1', { status: TaskStatus.Progress, timerId: 7 as unknown as Task['timerId'] }),
      makeTask('c2', { status: TaskStatus.Waiting }),
      makeTask('d1'),
      makeTask('other'),
    ])
  })
  afterEach(() => setSourceSubtasks('notion', false))

  it('asks only while the choice is open and the relation was found, and only on a parent with a preview', () => {
    const subItems = useNotionSubItems()
    expect(subItems.asksOn(tasks.task('p'))).toBe(true)
    expect(subItems.asksOn(tasks.task('other'))).toBe(false)
    notion.setSubItemRelation(null)
    expect(subItems.asksOn(tasks.task('p'))).toBe(false)
  })

  it('names every sub-item card of the connection in column order, and follows the board before the answer', () => {
    const subItems = useNotionSubItems()
    expect(subItems.leavingCards.value.map(card => [card.taskId, card.status]))
      .toEqual([['c1', TaskStatus.Progress], ['d1', TaskStatus.Open], ['c2', TaskStatus.Waiting]])
    expect(subItems.leavesJetzt.value).toBe(true)
    // stale case: the Jetzt card moved before the answer
    tasks.updateTask('c1', { status: TaskStatus.Open })
    expect(subItems.leavesJetzt.value).toBe(false)
    expect(subItems.previewOf(tasks.task('p')).map(r => r.place))
      .toEqual([{ kind: 'card', status: TaskStatus.Open }, { kind: 'card', status: TaskStatus.Waiting }, { kind: 'done' }])
  })

  it('yes: stops the Jetzt timer and pushes it, converts every parent, the cards leave; no other Notion write', async () => {
    syncTaskToIntegration.mockResolvedValue(undefined)
    await useNotionSubItems().answer(true)
    expect(stopTaskTimer).toHaveBeenCalledWith('c1')
    expect(syncTaskToIntegration).toHaveBeenCalledTimes(1)
    expect(syncTaskToIntegration.mock.calls[0]![0].id).toBe('c1')
    for (const write of [...Object.values(otherWrites), createTask]) expect(write).not.toHaveBeenCalled()
    expect(notion.subItems).toEqual({ kind: 'yes', relation: 'Unterelement' })
    expect(tasks.task('p')!.subtasks?.map(r => r.externalId)).toEqual(['c1', 'c2', 'c3'])
    expect(tasks.task('q')!.subtasks?.map(r => r.externalId)).toEqual(['d1'])
    expect(tasks.task('p')!.sourceSubItems).toBeUndefined()
    expect(tasks.tasks.map(t => t.id).sort()).toEqual(['other', 'p', 'q'])
    expect(toastAdd).toHaveBeenCalledTimes(1)
  })

  it('yes, D5: a Jetzt card whose push waits stays until the push went through, then leaves', async () => {
    let finish!: () => void
    syncTaskToIntegration.mockImplementation((task) => {
      tasks.updateTask(task.id, { pendingSync: { fields: ['timeSpentSeconds'] } as unknown as Task['pendingSync'] })
      return new Promise<void>((resolve) => { finish = () => { tasks.updateTask(task.id, { pendingSync: undefined }); resolve() } })
    })
    const done = useNotionSubItems().answer(true)
    await Promise.resolve()
    expect(tasks.task('c1')).not.toBeNull()
    expect(tasks.task('c2')).toBeNull()
    finish()
    await done
    expect(tasks.task('c1')).toBeNull()
  })

  it('no: stores null, nothing on the board changes, nothing is written, the question goes', async () => {
    const subItems = useNotionSubItems()
    const before = JSON.stringify(tasks.tasks)
    await subItems.answer(false)
    expect(notion.subItems).toEqual({ kind: 'no' })
    expect(JSON.stringify(tasks.tasks)).toBe(before)
    expect(stopTaskTimer).not.toHaveBeenCalled()
    expect(syncTaskToIntegration).not.toHaveBeenCalled()
    expect(subItems.asksOn(tasks.task('p'))).toBe(false)
    expect(toastAdd).toHaveBeenCalledTimes(1)
  })

  it('settings: switching off releases the open rows as tasks not planned (a ticked one waits for the fetch); switching on converts as the yes', async () => {
    syncTaskToIntegration.mockResolvedValue(undefined)
    const subItems = useNotionSubItems()
    await subItems.applySetting('Unterelement')
    expect(tasks.task('c2')).toBeNull()
    await subItems.applySetting(null)
    expect(notion.subItems).toEqual({ kind: 'no' })
    expect(tasks.task('p')!.subtasks).toBeUndefined()
    expect(tasks.task('c2')).toMatchObject({ status: TaskStatus.Open, notPlanned: true })
    expect(tasks.task('c3')).toBeNull()
  })

  it('settings off: a row whose create has not gone out becomes a task not planned, not lost (#990 review)', async () => {
    syncTaskToIntegration.mockResolvedValue(undefined)
    createTask.mockResolvedValue(undefined)
    const subItems = useNotionSubItems()
    await subItems.applySetting('Unterelement')
    const parent = tasks.task('p')!
    tasks.updateTask('p', { subtasks: [...parent.subtasks!, { id: 'local-1', title: 'Offline getippt', done: false }] })
    await subItems.applySetting(null)
    expect(createTask).toHaveBeenCalledTimes(1)
    expect(createTask).toHaveBeenCalledWith({ title: 'Offline getippt', status: TaskStatus.Open, notPlanned: true }, 'notion')
  })

  it('settings on with another relation than the one found: only the choice is stored; no card leaves now (#990 review)', async () => {
    const subItems = useNotionSubItems()
    expect(subItems.leavingCardsFor('Andere Relation')).toEqual([])
    expect(subItems.leavingCardsFor('Unterelement').map(card => card.taskId)).toEqual(['c1', 'd1', 'c2'])
    const before = JSON.stringify(tasks.tasks)
    await subItems.applySetting('Andere Relation')
    expect(notion.subItems).toEqual({ kind: 'yes', relation: 'Andere Relation' })
    expect(JSON.stringify(tasks.tasks)).toBe(before)
    expect(stopTaskTimer).not.toHaveBeenCalled()
  })

  describe('a relation picked by hand in the settings (#1061)', () => {
    it('names the cards the last fetch would turn into rows under it, in column order, without "not planned" ones', () => {
      tasks.setTasks([
        ...tasks.tasks,
        makeTask('s1', { status: TaskStatus.Waiting }),
        makeTask('s2', { status: TaskStatus.Progress }),
        makeTask('s3'),
        makeTask('s4', { notPlanned: true }),
        makeTask('local-s5', { source: 'local', externalId: null }),
      ])
      notion.setSubItemRows({ Unterelement: ['c1'], Schritte: ['s1', 's2', 's3', 's4', 's5', 'gone'] })
      const subItems = useNotionSubItems()
      expect(subItems.leavingCardsFor('Schritte')).toEqual([
        { taskId: 's2', title: 'Task s2', status: TaskStatus.Progress },
        { taskId: 's3', title: 'Task s3', status: TaskStatus.Open },
        { taskId: 's1', title: 'Task s1', status: TaskStatus.Waiting },
      ])
      expect(subItems.leavesJetztFor('Schritte')).toBe(true)
      // The found relation keeps its own list (its previews)
      expect(subItems.leavingCardsFor('Unterelement').map(card => card.taskId)).toEqual(['c1', 'd1', 'c2'])
    })

    it('a relation without rows on the board, or one the fetch never read, names no card and no Jetzt line', () => {
      notion.setSubItemRows({ Schritte: [] })
      const subItems = useNotionSubItems()
      expect(subItems.leavingCardsFor('Schritte')).toEqual([])
      expect(subItems.leavingCardsFor('Unbekannt')).toEqual([])
      expect(subItems.leavesJetztFor('Schritte')).toBe(false)
    })

    it('follows the board: a card moved to Jetzt or planned out before Speichern is named as it stands', () => {
      notion.setSubItemRows({ Schritte: ['other', 'd1'] })
      const subItems = useNotionSubItems()
      expect(subItems.leavingCardsFor('Schritte').map(card => card.taskId)).toEqual(['d1', 'other'])
      tasks.updateTask('d1', { status: TaskStatus.Progress })
      tasks.updateTask('other', { notPlanned: true })
      expect(subItems.leavingCardsFor('Schritte')).toEqual([{ taskId: 'd1', title: 'Task d1', status: TaskStatus.Progress }])
      expect(subItems.leavesJetztFor('Schritte')).toBe(true)
    })
  })
})
