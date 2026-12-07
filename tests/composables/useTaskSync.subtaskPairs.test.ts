/**
 * #1083, the systematic pass over the sub task sync with Notion (sub-items on): every pair of a request in flight and an
 * action on the task or its sub tasks that happens meanwhile or follows. One row per pair, each with the end state it
 * must leave in Notion and on the board after a fetch. The rows run the real `useTaskSync`, tasks store and
 * `NotionSource` against an in-memory Notion (`FakeNotion`): pages with a title, a done state, a sub-item relation, the
 * archive status and the trash. A fetch reads it the way Notion does: a sub-item of a trashed parent reads as a top page
 * (its parent relation is empty while the parent is in the trash, #1076), one of a status-archived parent stays off the
 * board (#1073). A request "in flight" is held at the fake (`hold`) until the row releases it, loses its answer (the
 * page is made, the client sees a network error) or fails it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { TaskStatus } from '~/types/taskStatus'
import type { Subtask, Task } from '~/types/task'
import { setSourceSubtasks } from '~/lib/taskSources'

const handleErrorMock = vi.fn()
vi.mock('~/composables/useErrorHandler', () => ({
  useErrorHandler: () => ({ handleError: handleErrorMock, handleSuccess: vi.fn() }),
}))
const statistics = { recordTaskCompletion: vi.fn(), removeTaskRecord: vi.fn(), updateTaskRecord: vi.fn(), syncExistingDoneTasks: vi.fn(), removeDiscardedTime: vi.fn() }
vi.mock('~/store/taskStatistics', () => ({ useTaskStatisticsStore: () => statistics }))
vi.mock('~/composables/useNotionDataSource', () => ({
  useNotionDataSource: () => ({ ensureDataSourceConfigured: vi.fn().mockResolvedValue(true) }),
}))

type Method = 'createTask' | 'updateTask' | 'archiveTask' | 'unarchiveTask' | 'createSubItem' | 'updateSubItem' | 'orderSubItems' | 'findLandedSubItem' | 'findLandedPage'
interface FakePage { id: string; title: string; done: boolean; parent: string | null; trashed: boolean; archived: boolean; createdAt: number }
type Outcome = 'release' | 'lose' | 'fail' | 'refuse' | 'deny' | 'land'
interface Gate { method: Method; arrived: Promise<void>; signal: () => void; decide: (outcome: Outcome) => void; decision: Promise<Outcome>; answer: Promise<void>; lost?: boolean }

const statusError = (statusCode: number, message = `HTTP ${statusCode}`) => Object.assign(new Error(message), { statusCode })

/** Notion as kan-do sees it through `NotionIntegration`, in memory. */
class FakeNotion {
  pages = new Map<string, FakePage>()
  children = new Map<string, string[]>()
  calls: Array<[Method, string]> = []
  private seq = 0
  private gates: Gate[] = []

  page(title: string, parent: string | null = null, id = `pg-${++this.seq}`): string {
    this.pages.set(id, { id, title, done: false, parent, trashed: false, archived: false, createdAt: now })
    if (parent) this.children.set(parent, [...(this.children.get(parent) ?? []), id])
    return id
  }

  /**
   * The next call of `method` waits at the fake until the row decides its outcome. `land` makes the page at Notion (a
   * fetch now reads it) and keeps the answer back until `answer` (`answerLost`: the answer never reaches the client, which
   * sees a network error).
   */
  hold(method: Method): { arrived: Promise<void>; release: () => void; lose: () => void; fail: () => void; refuse: () => void; deny: () => void; land: () => Promise<void>; answer: () => void; answerLost: () => void } {
    let signal!: () => void
    let decide!: Gate['decide']
    let answered!: () => void
    let landed!: () => void
    const arrived = new Promise<void>((resolve) => { signal = resolve })
    const decision = new Promise<Outcome>((resolve) => { decide = resolve })
    const answer = new Promise<void>((resolve) => { answered = resolve })
    const madeIt = new Promise<void>((resolve) => { landed = resolve })
    const gate: Gate = { method, arrived, signal, decide, decision, answer }
    this.gates.push(gate)
    this.landedSignals.set(answer, landed)
    return {
      arrived, release: () => decide('release'), lose: () => decide('lose'), fail: () => decide('fail'), refuse: () => decide('refuse'), deny: () => decide('deny'),
      land: () => { decide('land'); return madeIt }, answer: () => answered(), answerLost: () => { gate.lost = true; answered() },
    }
  }

  private landedSignals = new Map<Promise<void>, () => void>()

  private async run<T>(method: Method, key: string, effect: () => T): Promise<T> {
    this.calls.push([method, key])
    const index = this.gates.findIndex((gate) => gate.method === method)
    if (index !== -1) {
      const [gate] = this.gates.splice(index, 1)
      gate!.signal()
      const outcome = await gate!.decision
      if (outcome === 'fail') throw statusError(503)
      if (outcome === 'refuse') throw statusError(400, 'body failed validation')
      // A known answer that made nothing (a 503 from `fail` is an unknown outcome)
      if (outcome === 'deny') throw statusError(403)
      const result = effect()
      if (outcome === 'land') {
        this.landedSignals.get(gate!.answer)!()
        await gate!.answer
        if (gate!.lost) throw statusError(0, 'Network error')
      }
      if (outcome === 'lose') throw statusError(0, 'Network error')
      return result
    }
    return effect()
  }

  private live(id: string): FakePage {
    const found = this.pages.get(id)
    if (!found) throw statusError(404)
    if (found.trashed) throw statusError(400, "Can't edit block that is archived. You must unarchive the block before editing.")
    return found
  }

  /** Sub-items whose parent is the given page, in the relation's order; a trashed parent lists none (#1076). */
  private relationOf(parentId: string): string[] {
    if (this.pages.get(parentId)?.trashed) return []
    return (this.children.get(parentId) ?? []).filter((id) => this.pages.get(id)?.parent === parentId)
  }

  instance = {
    createTask: (draft: Partial<Task>) => this.run('createTask', draft.title ?? '', () => {
      const id = this.page(draft.title ?? 'Untitled')
      this.pages.get(id)!.done = draft.status === TaskStatus.Done
      return { ...(draft as Task), id: draft.id ?? id, source: 'notion' as const, externalId: id }
    }),
    updateTask: (task: Task) => this.run('updateTask', task.externalId ?? '', () => {
      const held = this.live(task.externalId!)
      held.title = task.title
      held.done = task.status === TaskStatus.Done
      held.archived = task.archivedAt != null
      return { ...task }
    }),
    archiveTask: (id: string) => this.run('archiveTask', id, () => {
      const held = this.pages.get(id)
      if (!held) throw statusError(404)
      // A second archive is answered 400 by Notion; `NotionIntegration.archiveTask` takes it as done
      held.trashed = true
    }),
    unarchiveTask: (id: string) => this.run('unarchiveTask', id, () => {
      const held = this.pages.get(id)
      if (!held) throw statusError(404)
      held.trashed = false
    }),
    createSubItem: (parentId: string, title: string) => this.run('createSubItem', title, () => this.page(title, parentId)),
    updateSubItem: (id: string, change: { title?: string; done?: boolean }) => this.run('updateSubItem', id, () => {
      const held = this.live(id)
      if (change.title !== undefined) held.title = change.title
      if (change.done !== undefined) held.done = change.done
    }),
    orderSubItems: (parentId: string, ids: readonly string[]) => this.run('orderSubItems', parentId, () => {
      this.live(parentId)
      const rest = (this.children.get(parentId) ?? []).filter((id) => !ids.includes(id))
      this.children.set(parentId, [...ids, ...rest])
    }),
    findLandedSubItem: (parentId: string, title: string, _since: number, claimed: ReadonlySet<string> = new Set()) => this.run('findLandedSubItem', title, () =>
      this.relationOf(parentId).find((id) => !claimed.has(id) && !this.pages.get(id)!.trashed && this.pages.get(id)!.title === title) ?? null),
    findLandedPage: (title: string, _since: number, claimed: ReadonlySet<string> = new Set()) => this.run('findLandedPage', title, () =>
      [...this.pages.values()].find((page) => !page.trashed && page.parent === null && page.title === title && !claimed.has(page.id))?.id ?? null),
    heldTimeSeconds: (seconds: number) => seconds,
    timeIsWritable: async () => true,
  }

  /** What a fetch of the board reads now: the top pages with their sub-items as rows. */
  board(): Task[] {
    const isTop = (page: FakePage): boolean => page.parent === null || this.pages.get(page.parent)?.trashed !== false
    return [...this.pages.values()]
      .filter((page) => !page.trashed && !page.archived && isTop(page))
      .map((page) => {
        const rows: Subtask[] = this.relationOf(page.id)
          .filter((id) => !this.pages.get(id)!.trashed)
          .map((id) => ({ id: `notion_${id}`, title: this.pages.get(id)!.title, done: this.pages.get(id)!.done, externalId: id }))
        return {
          id: page.id, source: 'notion', externalId: page.id, title: page.title, notes: null,
          status: page.done ? TaskStatus.Done : TaskStatus.Open, priority: 1, timeBoxSeconds: 0, timeSpentSeconds: 0,
          topicColorCode: null, topic: null, timerId: null, activity: null, createdAt: new Date(page.createdAt),
          ...(rows.length > 0 ? { subtasks: rows } : {}),
        } as Task
      })
  }

  /** The live (not trashed) pages by title, sorted; archived pages count as live. */
  liveTitles(): string[] {
    return [...this.pages.values()].filter((page) => !page.trashed).map((page) => page.title).sort()
  }

  count(title: string): number {
    return [...this.pages.values()].filter((page) => !page.trashed && page.title === title).length
  }
}

let fake = new FakeNotion()
const notionConfig = { isConfigured: true, hasDataSourceSelected: true, config: { token: 't', statusMapping: { archive: 'Archiviert' as string | null } } }
vi.mock('~/composables/useNotionIntegration', () => ({
  useNotionIntegration: () => ({ isConfigured: { value: true }, createInstance: () => fake.instance }),
}))
vi.mock('~/store/notionConfig', () => ({ useNotionConfigStore: () => notionConfig }))

/* eslint-disable import/first -- order-sensitive: mocks must be registered before the SUT is imported */
import { useTaskSync } from '~/composables/useTaskSync'
import { useTasksStore } from '~/store/tasks'
import { useBoardStore } from '~/store/board'
import { useTrashStore } from '~/store/trash'
import { mapHelpers } from '~/utils/mapHelpers'
import { subtaskPagesOf } from '~/lib/subtasks'
/* eslint-enable import/first */

const T0 = Date.parse('2026-12-04T10:00:00.000Z')
let now = T0
const tasks = () => useTasksStore()
const sync = () => useTaskSync()
const flush = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

/** The board of Notion task "Umzug" (row "Kartons") and an unrelated card "Andere", as kan-do and Notion hold it. */
const seed = (): void => {
  const parentPage = fake.page('Umzug', null, 'page-p1')
  fake.page('Kartons', parentPage, 'sub-1')
  fake.page('Andere', null, 'page-other')
  tasks().setTasks(fake.board().map((task) => (task.externalId === 'page-p1' ? { ...task, id: 'p1', subtasks: task.subtasks!.map((entry) => ({ ...entry, id: 's1' })) } : task)))
}

/** A Notion fetch landing now (read and merged at once), with the options of a real one. */
const fetchNotion = (read: Task[] = fake.board(), startedAt = now): void => {
  tasks().mergeTasks('notion', read, { fetchStartedAt: startedAt, pushing: sync().isPushing })
}

const rowsOf = (taskId = 'p1'): Subtask[] => tasks().task(taskId)?.subtasks ?? []
const addRow = (title = 'Neu'): Promise<boolean> => sync().editSubtasks('p1', [...rowsOf(), { id: 's-new', title, done: false }])
const tickRow = (rowId: string, done = true): Promise<boolean> => sync().editSubtasks('p1', rowsOf().map((entry) => (entry.id === rowId ? { ...entry, done } : entry)))
const dropRow = (rowId: string): Promise<boolean> => sync().editSubtasks('p1', rowsOf().filter((entry) => entry.id !== rowId))
const reorder = (): Promise<boolean> => sync().editSubtasks('p1', [...rowsOf()].reverse())

/** A Notion task made while Notion was unreachable: on the board with its marker, its page not created yet. */
const offlineMade = (): string => {
  tasks().addTask({ ...fake.board()[0]!, id: 'f1', externalId: null, title: 'Frisch', subtasks: undefined, pendingSync: { since: now, attempts: 0, lastError: null, upstreamDone: false } })
  return 'f1'
}

/** Phase 1 of a move to Local (the undo window is the caller's); returns what an undo needs. */
const moveToLocal = (taskId = 'p1') => tasks().reassignSource(taskId, 'local')!
const undoMove = (previous: ReturnType<typeof moveToLocal>): void => tasks().restoreMoveOrigin('p1', previous)

/** The delete window: the task off the board with its pending delete (`useTaskDeletion.deleteTaskWithUndo`). */
const deleteTask = (taskId = 'p1'): void => {
  const task = tasks().task(taskId)!
  tasks().addPendingDelete({ taskId, task: { ...task }, carryOver: null, state: 'waiting', requestedAt: now, fromStatus: task.status })
  tasks().removeTask(taskId)
}
/** The window closed: the trash entry, then the commit (`useTaskDeletion.closeDelete`). */
const closeDelete = async (taskId = 'p1') => {
  const pending = mapHelpers.get(tasks().pendingDeletes, taskId)!
  useTrashStore().add({ taskId, task: pending.task, deletedAt: now, fromStatus: pending.task.status, carryOver: null })
  return sync().commitTaskDelete(taskId)
}
/** Undo inside the window (`useTaskDeletion.undoDelete`). */
const undoDelete = (taskId = 'p1'): void => {
  const pending = mapHelpers.get(tasks().pendingDeletes, taskId)!
  tasks().removePendingDelete(taskId)
  tasks().undeleteTask(taskId, pending.task.externalId, pending.task.pendingMove?.fromExternalId, subtaskPagesOf(pending.task))
  if (!tasks().task(taskId)) tasks().addTask(pending.task)
}
const restoreFromTrash = async (taskId = 'p1'): Promise<void> => {
  const entry = useTrashStore().entries.find((candidate) => candidate.taskId === taskId)!
  await sync().restoreTask(entry)
}
/** The trashed task's page and its sub-items are gone from Notion for good (deleted from its trash): a restore creates it anew. */
const goneForGood = (): void => {
  for (const id of ['page-p1', 'sub-1']) fake.pages.delete(id)
  fake.children.delete('page-p1')
}
/**
 * #1092's start: "Umzug" (row "Kartons") is in the trash, its page gone for good; a restore creates the page anew, the
 * answer is lost, and a fetch hands the landed page to the trash entry (#545), whose queued delete is to archive it.
 */
const restoreCreateTaken = async (): Promise<void> => {
  deleteTask(); await closeDelete(); goneForGood()
  const gate = fake.hold('createTask'); const restore = restoreFromTrash(); await reached(gate)
  await gate.land(); gate.answerLost(); await restore.catch(() => undefined)
  fetchNotion()
  expect(useTrashStore().entries.find((entry) => entry.taskId === 'p1')?.task.externalId).not.toBe('page-p1')
  expect(mapHelpers.has(tasks().pendingDeletes, 'p1')).toBe(true)
}
const archive = async (): Promise<void> => {
  tasks().archiveTasks(['p1'])
  await sync().syncArchiveStatusForTasks(['p1'])
}

/** The board after a fetch: every card with its rows (title, done), sorted by title. */
const boardAfterFetch = (): Array<[string, string]> => {
  fetchNotion()
  return tasks().tasks
    .filter((task) => !task.archivedAt)
    .map((task): [string, string] => [task.title, (task.subtasks ?? []).map((entry) => `${entry.title}${entry.done ? '✓' : ''}`).join(',')])
    .sort(([a], [b]) => a.localeCompare(b))
}

interface Row {
  /** The request in flight. */
  inFlight: string
  /** What happens meanwhile or after. */
  action: string
  run: () => Promise<void>
  /** Live (not trashed) Notion pages by title, sorted, at the end. */
  notion: string[]
  /** The board after a fetch at the end: [card title, rows]. */
  board: Array<[string, string]>
}

/** Waits until a held request has reached the fake. */
const reached = async (gate: { arrived: Promise<void> }): Promise<void> => { await gate.arrived }
/** Time passes beyond the window in which a create with an unknown outcome may still land. */
const later = (): void => { now += 10 * 60_000 }

interface PersistedState { tasks: unknown; trash: unknown; board: unknown }
/**
 * What the stores persist right now, as the app's data file holds it (#1091): a row takes it while a request is held,
 * lets that request end in the old app (its module-level guards, a move's or a restore's, are released), then restarts from it.
 */
const persisted = (): PersistedState =>
  JSON.parse(JSON.stringify({ tasks: tasks().$state, trash: useTrashStore().$state, board: useBoardStore().$state }))

/**
 * The app closes and starts again (#1084): what the stores persist goes through JSON into a fresh Pinia, and with it a
 * fresh `useTaskSync`; whatever was in flight never answers, and every in-memory record (pushes, writes, revisions) is gone.
 * `saved`: the state at the moment the app closed (`persisted`), now by default.
 */
const restart = (saved: PersistedState = persisted()): void => {
  const state = JSON.parse(JSON.stringify(saved))
  setActivePinia(createPinia())
  tasks().$patch(state.tasks)
  useTrashStore().$patch(state.trash)
  useBoardStore().$patch(state.board)
}
const renameRow = (rowId: string, title: string): Promise<boolean> => sync().editSubtasks('p1', rowsOf().map((entry) => (entry.id === rowId ? { ...entry, title } : entry)))

const ROWS: Row[] = [
  // ── A sub task create in flight ──────────────────────────────────────────────────────────────────────────────
  {
    inFlight: 'sub task create', action: 'move to Local, the create answers, then the move commits (#1083)',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      moveToLocal(); gate.release(); await push
      await sync().commitTaskMove('p1')
    },
    notion: ['Andere'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create', action: 'move to Local, the move commits before the create answers',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      moveToLocal(); const commit = sync().commitTaskMove('p1'); await flush(); gate.release(); await push; await commit
      await sync().commitPendingMoves()
    },
    notion: ['Andere'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create, answer lost', action: 'move to Local, the move commits',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      moveToLocal(); gate.lose(); await push
      await sync().commitTaskMove('p1')
    },
    notion: ['Andere'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create', action: 'move to Local, undo the move, flush',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      const previous = moveToLocal(); gate.release(); await push
      undoMove(previous); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create, answer lost', action: 'move to Local, undo the move, flush',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      const previous = moveToLocal(); gate.lose(); await push
      undoMove(previous); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create', action: 'delete, the create answers, the delete commits',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      deleteTask(); gate.release(); await push
      await closeDelete()
    },
    notion: ['Andere'], board: [['Andere', '']],
  },
  {
    inFlight: 'sub task create', action: 'delete, the delete commits before the create answers',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      deleteTask(); const commit = closeDelete(); await flush(); gate.release(); await push; await commit
      await sync().syncPendingChanges()
    },
    notion: ['Andere'], board: [['Andere', '']],
  },
  {
    inFlight: 'sub task create, answer lost', action: 'delete, the delete commits',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      deleteTask(); gate.lose(); await push
      await closeDelete()
    },
    notion: ['Andere'], board: [['Andere', '']],
  },
  {
    inFlight: 'sub task create', action: 'delete, undo the delete, flush',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      deleteTask(); gate.release(); await push
      undoDelete(); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create, answer lost', action: 'delete, undo the delete, flush',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      deleteTask(); gate.lose(); await push
      undoDelete(); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create', action: 'delete, the delete commits, restore from the trash',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      deleteTask(); gate.release(); await push
      await closeDelete(); await restoreFromTrash(); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create', action: 'archive the task (archive status)',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      const archived = archive(); gate.release(); await push; await archived
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', '']],
  },
  {
    inFlight: 'sub task create', action: 'a fetch reads Notion after the create landed and merges before the answer',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      const startedAt = now
      // The page exists at Notion before the answer reaches kan-do: run the effect, read, then answer
      gate.release(); const read = await (async () => { await flush(); return fake.board() })()
      fetchNotion(read, startedAt); await push
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create', action: 'a reconnect flush runs meanwhile',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      const flushed = sync().syncPendingChanges(); gate.release(); await push; await flushed
      await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create', action: 'the user deletes that row meanwhile (#1065)',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      const dropped = dropRow('s-new'); gate.release(); await push; await dropped
      await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'sub task create', action: 'the user ticks that row meanwhile',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      const ticked = tickRow('s-new'); gate.release(); await push; await ticked
      await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu✓']],
  },
  {
    inFlight: 'sub task create', action: 'move to Local, delete the moved task, the create answers, the delete commits',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      moveToLocal(); deleteTask(); gate.release(); await push
      await closeDelete()
    },
    notion: ['Andere'], board: [['Andere', '']],
  },
  {
    inFlight: 'sub task create, answer lost', action: 'a reconnect flush (the task stays)',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      gate.lose(); await push
      await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create, refused (hazard: the removal goes on)', action: 'move to Local, the move commits',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      moveToLocal(); const commit = sync().commitTaskMove('p1'); await flush(); gate.refuse(); await push; await commit
      expect(await sync().commitTaskMove('p1')).toBe('committed')
    },
    notion: ['Andere'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create, refused (hazard: the removal goes on)', action: 'delete, the delete commits',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      deleteTask(); gate.refuse(); await push
      expect(await closeDelete()).toBe('committed')
    },
    notion: ['Andere'], board: [['Andere', '']],
  },
  {
    inFlight: 'sub task create', action: 'move to Local and undo it before the answer, flush',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      undoMove(moveToLocal()); gate.release(); await push
      await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create', action: 'delete and undo it before the answer, flush',
    run: async () => {
      const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
      deleteTask(); undoDelete(); gate.release(); await push
      await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  // ── A tick in flight ─────────────────────────────────────────────────────────────────────────────────────────
  {
    inFlight: 'tick', action: 'move to Local, the move commits',
    run: async () => {
      const gate = fake.hold('updateSubItem'); const push = tickRow('s1'); await reached(gate)
      moveToLocal(); gate.release(); await push
      await sync().commitTaskMove('p1')
    },
    notion: ['Andere'], board: [['Andere', ''], ['Umzug', 'Kartons✓']],
  },
  {
    inFlight: 'tick', action: 'delete, the delete commits',
    run: async () => {
      const gate = fake.hold('updateSubItem'); const push = tickRow('s1'); await reached(gate)
      deleteTask(); gate.release(); await push
      await closeDelete()
    },
    notion: ['Andere'], board: [['Andere', '']],
  },
  {
    inFlight: 'tick', action: 'delete, undo the delete, flush',
    run: async () => {
      const gate = fake.hold('updateSubItem'); const push = tickRow('s1'); await reached(gate)
      deleteTask(); gate.release(); await push
      undoDelete(); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons✓']],
  },
  {
    inFlight: 'tick, request fails', action: 'move to Local, undo the move, flush',
    run: async () => {
      const gate = fake.hold('updateSubItem'); const push = tickRow('s1'); await reached(gate)
      const previous = moveToLocal(); gate.fail(); await push
      undoMove(previous); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons✓']],
  },
  {
    inFlight: 'tick', action: 'archive the task (archive status)',
    run: async () => {
      const gate = fake.hold('updateSubItem'); const push = tickRow('s1'); await reached(gate)
      const archived = archive(); gate.release(); await push; await archived
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', '']],
  },
  // ── An edit of the task itself in flight ─────────────────────────────────────────────────────────────────────
  {
    inFlight: 'task edit (title)', action: 'move to Local, the move commits',
    run: async () => {
      const gate = fake.hold('updateTask'); const push = sync().editTask('p1', { title: 'Umzug neu' }); await reached(gate)
      moveToLocal(); gate.release(); await push
      await sync().commitTaskMove('p1')
    },
    notion: ['Andere'], board: [['Andere', ''], ['Umzug neu', 'Kartons']],
  },
  {
    inFlight: 'task edit (title)', action: 'delete, the delete commits',
    run: async () => {
      const gate = fake.hold('updateTask'); const push = sync().editTask('p1', { title: 'Umzug neu' }); await reached(gate)
      deleteTask(); gate.release(); await push
      await closeDelete()
    },
    notion: ['Andere'], board: [['Andere', '']],
  },
  {
    inFlight: 'task edit, then a sub task create in the same push', action: 'move to Local between the two, the move commits',
    run: async () => {
      const gate = fake.hold('updateTask'); const push = sync().editTask('p1', { title: 'Umzug neu' }); await reached(gate)
      const added = addRow(); moveToLocal(); gate.release(); await push; await added
      await sync().commitTaskMove('p1')
    },
    notion: ['Andere'], board: [['Andere', ''], ['Umzug neu', 'Kartons,Neu']],
  },
  // ── A row removal in flight ──────────────────────────────────────────────────────────────────────────────────
  {
    inFlight: 'row removal', action: 'move to Local, the move commits',
    run: async () => {
      const gate = fake.hold('archiveTask'); const push = dropRow('s1'); await reached(gate)
      moveToLocal(); gate.release(); await push
      await sync().commitTaskMove('p1')
    },
    notion: ['Andere'], board: [['Andere', ''], ['Umzug', '']],
  },
  {
    inFlight: 'row removal', action: 'move to Local, undo the move, flush',
    run: async () => {
      const gate = fake.hold('archiveTask'); const push = dropRow('s1'); await reached(gate)
      const previous = moveToLocal(); gate.release(); await push
      undoMove(previous); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Umzug'], board: [['Andere', ''], ['Umzug', '']],
  },
  {
    inFlight: 'row removal', action: 'delete, the delete commits, restore from the trash',
    run: async () => {
      const gate = fake.hold('archiveTask'); const push = dropRow('s1'); await reached(gate)
      deleteTask(); gate.release(); await push
      await closeDelete(); await restoreFromTrash(); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Umzug'], board: [['Andere', ''], ['Umzug', '']],
  },
  // ── An order write in flight ─────────────────────────────────────────────────────────────────────────────────
  {
    inFlight: 'order write', action: 'move to Local, the move commits',
    run: async () => {
      const second = fake.page('Zweite', 'page-p1', 'sub-2')
      tasks().setTasks(tasks().tasks.map((task) => (task.id === 'p1' ? { ...task, subtasks: [...task.subtasks!, { id: 's2', title: 'Zweite', done: false, externalId: second }] } : task)))
      const gate = fake.hold('orderSubItems'); const push = reorder(); await reached(gate)
      moveToLocal(); gate.release(); await push
      await sync().commitTaskMove('p1')
    },
    notion: ['Andere'], board: [['Andere', ''], ['Umzug', 'Zweite,Kartons']],
  },
  // ── A sub task create cut off by closing the app (#1084) ─────────────────────────────────────────────────────
  {
    inFlight: 'sub task create, the app closes after Notion made the sub-item', action: 'restart, flush',
    run: async () => {
      const gate = fake.hold('createSubItem'); void addRow(); await reached(gate); await gate.land()
      restart(); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create, the app closes before Notion made the sub-item', action: 'restart, flush',
    run: async () => {
      const gate = fake.hold('createSubItem'); void addRow(); await reached(gate)
      restart(); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create, the app closes after Notion made the sub-item', action: 'restart, a fetch lands, flush',
    run: async () => {
      const gate = fake.hold('createSubItem'); void addRow(); await reached(gate); await gate.land()
      restart(); fetchNotion(); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Neu', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu']],
  },
  {
    inFlight: 'sub task create, the app closes after Notion made the sub-item', action: 'restart, rename the row',
    run: async () => {
      const gate = fake.hold('createSubItem'); void addRow(); await reached(gate); await gate.land()
      restart(); later(); await renameRow('s-new', 'Neu umbenannt')
    },
    notion: ['Andere', 'Kartons', 'Neu umbenannt', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons,Neu umbenannt']],
  },
  {
    inFlight: 'sub task create, the app closes after Notion made the sub-item', action: 'restart, delete the row',
    run: async () => {
      const gate = fake.hold('createSubItem'); void addRow(); await reached(gate); await gate.land()
      restart(); await dropRow('s-new')
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'sub task create', action: 'delete the row, the app closes after Notion made the sub-item, restart',
    run: async () => {
      const gate = fake.hold('createSubItem'); void addRow(); await reached(gate)
      void dropRow('s-new'); await gate.land()
      restart(); await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  // ── The task's own create in flight ──────────────────────────────────────────────────────────────────────────
  {
    inFlight: 'create of a task made offline (a row added while it is on its way)', action: 'move to Local, the move commits',
    run: async () => {
      const id = offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncPendingChanges(); await reached(gate)
      const edited = sync().editSubtasks(id, [{ id: 'f-row', title: 'Teil', done: false }])
      moveToLocal(id); gate.release(); await created; await edited
      await sync().commitTaskMove(id)
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Frisch', 'Teil'], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'create of a task made offline (a row added while it is on its way)', action: 'delete, the delete commits',
    run: async () => {
      const id = offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncPendingChanges(); await reached(gate)
      const edited = sync().editSubtasks(id, [{ id: 'f-row', title: 'Teil', done: false }])
      deleteTask(id); gate.release(); await created; await edited
      await closeDelete(id)
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'create of a task made offline, its page fetched as a card before the answer (#555)', action: 'delete, the delete commits',
    run: async () => {
      const id = offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncPendingChanges(); await reached(gate)
      await gate.land(); fetchNotion()
      deleteTask(id); gate.answer(); await created
      await closeDelete(id)
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'create of a task made offline, its page fetched as a card before the answer (#555)', action: 'move to Local, the move commits',
    run: async () => {
      const id = offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncPendingChanges(); await reached(gate)
      await gate.land(); fetchNotion()
      moveToLocal(id); gate.answer(); await created
      await sync().commitTaskMove(id)
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Frisch', ''], ['Umzug', 'Kartons']],
  },
  // ── #1086: the create's page fetched as a card before the answer, then the answer lost ─────────────────────────
  {
    inFlight: 'create of a task made offline, its page fetched as a card, the answer lost (#1086)', action: 'the next push',
    run: async () => {
      const id = offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncPendingChanges(); await reached(gate)
      await gate.land(); fetchNotion(); gate.answerLost(); await created
      // The task takes the page the fetched card holds at once, keeps its id, and the card goes
      expect(tasks().task(id)?.externalId).not.toBeNull()
      expect(tasks().task(id)?.pendingSync?.createUncertain).toBeUndefined()
      expect(tasks().tasks.filter((task) => task.title === 'Frisch').map((task) => task.id)).toEqual([id])
      await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Frisch', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Frisch', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'create of a task made offline, its page fetched as a card, the answer lost (#1086)', action: 'delete, the delete commits',
    run: async () => {
      const id = offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncPendingChanges(); await reached(gate)
      await gate.land(); fetchNotion(); gate.answerLost(); await created
      deleteTask(id); await closeDelete(id)
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'create of a task made offline, its page fetched as a card, the answer lost (#1086)', action: 'move to Local, the move commits',
    run: async () => {
      const id = offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncPendingChanges(); await reached(gate)
      await gate.land(); fetchNotion(); gate.answerLost(); await created
      moveToLocal(id); await sync().commitTaskMove(id)
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Frisch', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'move of a Local task to Notion, its page fetched as a card, the answer lost (#1086)', action: 'flush',
    run: async () => {
      tasks().addTask({ ...fake.board()[0]!, id: 'l1', source: 'local', externalId: null, title: 'Lokal', subtasks: undefined })
      tasks().reassignSource('l1', 'notion')
      const gate = fake.hold('createTask'); const commit = sync().commitTaskMove('l1'); await reached(gate)
      await gate.land(); fetchNotion(); gate.answerLost(); await commit
      expect(tasks().task('l1')?.externalId).not.toBeNull()
      expect(tasks().tasks.filter((task) => task.title === 'Lokal').map((task) => task.id)).toEqual(['l1'])
    },
    notion: ['Andere', 'Kartons', 'Lokal', 'Umzug'], board: [['Andere', ''], ['Lokal', ''], ['Umzug', 'Kartons']],
  },
  // ── A page create cut off by closing the app (#1091) ─────────────────────────────────────────────────────────
  {
    inFlight: 'create of a task made offline, the app closes after Notion made the page', action: 'restart, flush',
    run: async () => {
      const id = offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncPendingChanges(); await reached(gate)
      await gate.land(); const saved = persisted(); gate.answerLost(); await created
      restart(saved); await sync().syncPendingChanges()
      expect(tasks().task(id)?.externalId).not.toBeNull()
    },
    notion: ['Andere', 'Frisch', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Frisch', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'create of a task made offline, the app closes before Notion made the page', action: 'restart, flush',
    run: async () => {
      offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncPendingChanges(); await reached(gate)
      const saved = persisted(); gate.fail(); await created
      restart(saved); await sync().syncPendingChanges()
      // Nothing found, but the cut-off create may still land: the push waits out the landing window
      expect(fake.count('Frisch')).toBe(0)
    },
    notion: ['Andere', 'Frisch', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Frisch', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'create of a task made offline, the app closes after Notion made the page', action: 'restart, a fetch lands, flush',
    run: async () => {
      const id = offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncPendingChanges(); await reached(gate)
      await gate.land(); const saved = persisted(); gate.answerLost(); await created
      restart(saved); fetchNotion()
      // The fetch hands the page to the task that waits for it: no card of its own
      expect(tasks().tasks.filter((task) => task.title === 'Frisch').map((task) => task.id)).toEqual([id])
      await sync().syncPendingChanges()
    },
    notion: ['Andere', 'Frisch', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Frisch', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'create of a task made offline, the app closes after Notion made the page', action: 'restart, rename the task',
    run: async () => {
      const id = offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncPendingChanges(); await reached(gate)
      await gate.land(); const saved = persisted(); gate.answerLost(); await created
      restart(saved); await sync().editTask(id, { title: 'Frisch neu' })
    },
    notion: ['Andere', 'Frisch neu', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Frisch neu', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'create of a task made offline, the app closes after Notion made the page', action: 'restart, delete, the delete commits',
    run: async () => {
      const id = offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncPendingChanges(); await reached(gate)
      await gate.land(); const saved = persisted(); gate.answerLost(); await created
      restart(saved); deleteTask(id); await closeDelete(id)
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'move of a Local task to Notion, the app closes after Notion made the page', action: 'restart, the move commits',
    run: async () => {
      tasks().addTask({ ...fake.board()[0]!, id: 'l1', source: 'local', externalId: null, title: 'Lokal', subtasks: undefined })
      tasks().reassignSource('l1', 'notion')
      const gate = fake.hold('createTask'); const commit = sync().commitTaskMove('l1'); await reached(gate)
      await gate.land(); const saved = persisted(); gate.answerLost(); await commit
      restart(saved); await sync().commitTaskMove('l1')
      expect(tasks().task('l1')?.externalId).not.toBeNull()
    },
    notion: ['Andere', 'Kartons', 'Lokal', 'Umzug'], board: [['Andere', ''], ['Lokal', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'restore of a task whose page is gone for good, the app closes after Notion made the page', action: 'restart, restore again',
    run: async () => {
      deleteTask(); await closeDelete(); goneForGood()
      const gate = fake.hold('createTask'); const restore = restoreFromTrash(); await reached(gate)
      await gate.land(); const saved = persisted(); gate.answerLost(); await restore.catch(() => undefined)
      restart(saved); await restoreFromTrash()
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  // ── A restore's create in doubt whose landed page a trash entry took (#1092) ────────────────────────────────
  {
    inFlight: 'restore of a task whose page is gone for good, the answer lost, a fetch hands the page to the entry', action: 'restore again',
    run: async () => {
      await restoreCreateTaken()
      await restoreFromTrash()
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'restore of a task whose page is gone for good, the answer lost, a fetch hands the page to the entry', action: 'flush (the queued delete commits), restore again',
    run: async () => {
      await restoreCreateTaken()
      await sync().syncPendingChanges()
      expect(mapHelpers.has(tasks().pendingDeletes, 'p1')).toBe(false)
      await restoreFromTrash()
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'restore of a task whose page is gone for good, the answer lost, a fetch hands the page to the entry', action: 'the queued delete archives the page, its answer lost, restore again',
    run: async () => {
      await restoreCreateTaken()
      const gate = fake.hold('archiveTask'); const flushed = sync().syncPendingChanges(); await reached(gate)
      gate.lose(); await flushed
      expect(mapHelpers.get(tasks().pendingDeletes, 'p1')?.sent).toBe(true)
      await restoreFromTrash()
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'restore of a task whose page is gone for good, its page fetched as a card, the answer lost', action: 'restore again',
    run: async () => {
      deleteTask(); await closeDelete(); goneForGood()
      const gate = fake.hold('createTask'); const restore = restoreFromTrash(); await reached(gate)
      await gate.land(); fetchNotion(); gate.answerLost(); await restore.catch(() => undefined)
      // The entry takes the page the fetched card holds, and the card goes (#1086 at the restore site)
      expect(tasks().tasks.filter((task) => task.title === 'Umzug')).toHaveLength(0)
      await restoreFromTrash()
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'task edit (title)', action: 'delete, the delete commits before the edit answers',
    run: async () => {
      const gate = fake.hold('updateTask'); const push = sync().editTask('p1', { title: 'Umzug neu' }); await reached(gate)
      deleteTask(); const commit = closeDelete(); await flush(); gate.release(); await push; await commit
      expect(handleErrorMock).not.toHaveBeenCalled()
    },
    notion: ['Andere'], board: [['Andere', '']],
  },
  // ── A removal in flight ──────────────────────────────────────────────────────────────────────────────────────
  {
    inFlight: 'delete commit (parent archive)', action: 'a fetch lands meanwhile',
    run: async () => {
      deleteTask(); const gate = fake.hold('archiveTask'); const commit = closeDelete(); await reached(gate)
      gate.release(); await flush(); fetchNotion(); await commit
    },
    notion: ['Andere'], board: [['Andere', '']],
  },
  {
    inFlight: 'move commit (origin archive)', action: 'a fetch lands meanwhile',
    run: async () => {
      moveToLocal(); const gate = fake.hold('archiveTask'); const commit = sync().commitTaskMove('p1'); await reached(gate)
      gate.release(); await flush(); fetchNotion(); await commit
    },
    notion: ['Andere'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
  {
    inFlight: 'move commit, origin archive fails', action: 'delete the moved task, the delete commits',
    run: async () => {
      moveToLocal(); const gate = fake.hold('archiveTask'); const commit = sync().commitTaskMove('p1'); await reached(gate)
      gate.fail(); await commit
      deleteTask(); await closeDelete()
    },
    notion: ['Andere'], board: [['Andere', '']],
  },
  {
    inFlight: 'restore (parent un-archive)', action: 'a fetch lands meanwhile',
    run: async () => {
      deleteTask(); await closeDelete()
      const gate = fake.hold('unarchiveTask'); const restore = restoreFromTrash(); await reached(gate)
      gate.release(); await flush(); fetchNotion(); await restore
    },
    notion: ['Andere', 'Kartons', 'Umzug'], board: [['Andere', ''], ['Umzug', 'Kartons']],
  },
]

describe('the sub task sync with Notion, every action pair (#1083)', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    fake = new FakeNotion()
    handleErrorMock.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    now = T0
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    setSourceSubtasks('notion', true)
    useBoardStore().setSources({ connected: ['notion'], default: 'notion' })
    seed()
  })
  afterEach(() => {
    setSourceSubtasks('notion', false)
    vi.restoreAllMocks()
  })

  it.each(ROWS)('$inFlight × $action', async (row) => {
    await row.run()
    later()
    // Whatever still waits (a doubt that waited for a late create, a queued removal) goes out now
    await sync().syncPendingChanges()
    expect(fake.liveTitles()).toEqual(row.notion)
    expect(boardAfterFetch()).toEqual(row.board)
    // No row is held twice in Notion
    for (const title of new Set(fake.liveTitles())) expect(fake.count(title), title).toBe(1)
  })

  it('notes the doubt of a sub task create on the marker before the request goes out (#1084)', async () => {
    const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
    expect(tasks().task('p1')?.pendingSync?.subtaskCreatesUncertain?.['s-new']).toEqual({ since: T0, at: T0, title: 'Neu' })
    gate.release(); await push
    expect(tasks().task('p1')?.pendingSync).toBeUndefined()
  })

  it.each(['refuse', 'deny'] as const)('a sub task create whose answer says nothing was made (%s) leaves no doubt: the retry creates at once (#1084)', async (outcome) => {
    const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
    gate[outcome](); await push
    expect(tasks().task('p1')?.pendingSync?.subtaskCreatesUncertain).toBeUndefined()
    fake.calls.length = 0
    await sync().syncPendingChanges()
    expect(fake.calls.map(([method]) => method)).not.toContain('findLandedSubItem')
    expect(fake.count('Neu')).toBe(1)
  })

  it('a task added online whose page a fetch made a card of before the lost answer takes that page (#1086)', async () => {
    const gate = fake.hold('createTask'); const adding = sync().createTask({ title: 'Anruf', status: TaskStatus.Open }, 'notion'); await reached(gate)
    await gate.land(); fetchNotion(); gate.answerLost(); await adding
    const cards = tasks().tasks.filter((task) => task.title === 'Anruf')
    expect(cards).toHaveLength(1)
    expect(cards[0]!.externalId).not.toBeNull()
    expect(cards[0]!.id).not.toBe(cards[0]!.externalId)
    later(); await sync().syncPendingChanges()
    expect(fake.count('Anruf')).toBe(1)
    expect(tasks().tasks.filter((task) => task.title === 'Anruf')).toHaveLength(1)
  })

  it('a lost create answer never takes a card that was on the board before or that holds local changes (#1086)', async () => {
    // A card of that title from before the create, and one a fetch makes meanwhile that the user changes at once
    fake.page('Frisch', null, 'page-before'); fetchNotion()
    const id = offlineMade(); const gate = fake.hold('createTask'); const created = sync().syncTaskToIntegration(tasks().task(id)!); await reached(gate)
    fake.page('Frisch', null, 'page-other'); fetchNotion()
    tasks().markPendingSync('page-other')
    // The create made nothing, but its answer is unknown
    gate.fail(); await created
    expect(tasks().task(id)?.externalId).toBeNull()
    expect(tasks().task(id)?.pendingSync?.createUncertain).toBeDefined()
    expect(tasks().tasks.filter((task) => task.title === 'Frisch').map((task) => task.id).sort()).toEqual([id, 'page-before', 'page-other'].sort())
    later(); await sync().syncPendingChanges()
    expect(fake.count('Frisch')).toBe(3)
    expect(new Set(tasks().tasks.filter((task) => task.title === 'Frisch').map((task) => task.externalId)).size).toBe(3)
  })

  it('a lost create answer leaves the cards alone while another create of the source is on its way (#1086)', async () => {
    const first = offlineMade()
    tasks().addTask({ ...tasks().task(first)!, id: 'f2' })
    // Both creates are on their way; the first one's page lands and a fetch makes a card of it
    const gateA = fake.hold('createTask'); const pushA = sync().syncTaskToIntegration(tasks().task(first)!); await reached(gateA)
    const gateB = fake.hold('createTask'); const pushB = sync().syncTaskToIntegration(tasks().task('f2')!); await reached(gateB)
    await gateA.land(); fetchNotion()
    // The second create made nothing and its answer is lost: the card is not its page, whatever the title says
    gateB.fail(); await pushB
    expect(tasks().task('f2')?.externalId).toBeNull()
    gateA.answer(); await pushA
    later(); await sync().syncPendingChanges()
    expect(tasks().task(first)?.externalId).not.toBeNull()
    expect(tasks().task('f2')?.externalId).not.toBeNull()
    expect(tasks().task('f2')?.externalId).not.toBe(tasks().task(first)?.externalId)
    expect(fake.count('Frisch')).toBe(2)
    expect(tasks().tasks.filter((task) => task.title === 'Frisch')).toHaveLength(2)
  })

  it('a push whose create answered and whose sub task step lost its answer hands over no card (#1093 review)', async () => {
    // f3's create is on its way; f1's create answers at once, then its sub task create is held
    tasks().addTask({ ...fake.board()[0]!, id: 'f3', externalId: null, title: 'Frisch', subtasks: undefined, pendingSync: { since: now, attempts: 0, lastError: null, upstreamDone: false } })
    tasks().addTask({ ...fake.board()[0]!, id: 'f1', externalId: null, title: 'Anders', subtasks: undefined, pendingSync: { since: now, attempts: 0, lastError: null, upstreamDone: false } })
    const gateA = fake.hold('createTask'); const pushA = sync().syncTaskToIntegration(tasks().task('f3')!); await reached(gateA)
    const gateB = fake.hold('createSubItem'); const pushF1 = sync().editSubtasks('f1', [{ id: 'r1', title: 'Teil', done: false }]); await reached(gateB)
    // f3's page lands and a fetch makes a card of it; then f2 waits with a doubt of that title
    await gateA.land(); fetchNotion()
    tasks().addTask({ ...fake.board()[0]!, id: 'f2', externalId: null, title: 'Frisch', subtasks: undefined, pendingSync: { since: now, attempts: 0, lastError: null, upstreamDone: false, createUncertain: { since: now, at: now, title: 'Frisch' } } })
    // f1's sub task create loses its answer: f1's own create had answered, so nothing of its window is handed over
    gateB.lose(); await pushF1
    expect(tasks().task('f2')?.externalId).toBeNull()
    gateA.answer(); await pushA
    later(); await sync().syncPendingChanges()
    expect(tasks().task('f2')?.externalId).not.toBeNull()
    expect(tasks().task('f2')?.externalId).not.toBe(tasks().task('f3')?.externalId)
    expect(fake.count('Frisch')).toBe(2)
  })

  it('notes the doubt of a page create on its owner before the request goes out, and sends no lookup for it (#1091)', async () => {
    // The push of a task made offline
    const id = offlineMade(); const gate = fake.hold('createTask'); const push = sync().syncPendingChanges(); await reached(gate)
    expect(tasks().task(id)?.pendingSync?.createUncertain).toEqual({ since: T0, at: T0, title: 'Frisch' })
    gate.release(); await push
    expect(tasks().task(id)?.pendingSync).toBeUndefined()
    // A move's target create
    tasks().addTask({ ...fake.board()[0]!, id: 'l1', source: 'local', externalId: null, title: 'Lokal', subtasks: undefined })
    tasks().reassignSource('l1', 'notion')
    const moveGate = fake.hold('createTask'); const commit = sync().commitTaskMove('l1'); await reached(moveGate)
    expect(tasks().task('l1')?.pendingSync?.createUncertain).toEqual({ since: T0, at: T0, title: 'Lokal' })
    moveGate.release(); await commit
    expect(tasks().task('l1')?.pendingSync?.createUncertain).toBeUndefined()
    // A restore that creates the page anew
    deleteTask(); await closeDelete(); goneForGood()
    const restoreGate = fake.hold('createTask'); const restore = restoreFromTrash(); await reached(restoreGate)
    expect(useTrashStore().entry('p1')?.createUncertain).toEqual({ since: T0, at: T0, title: 'Umzug' })
    restoreGate.release(); await restore
    expect(useTrashStore().entry('p1')).toBeUndefined()
    expect(fake.calls.map(([method]) => method)).not.toContain('findLandedPage')
  })

  it.each(['refuse', 'deny'] as const)('a page create whose answer says nothing was made (%s) leaves no doubt: the retry creates at once (#1091)', async (outcome) => {
    const id = offlineMade(); const gate = fake.hold('createTask'); const push = sync().syncPendingChanges(); await reached(gate)
    gate[outcome](); await push
    expect(tasks().task(id)?.pendingSync?.createUncertain).toBeUndefined()
    fake.calls.length = 0
    await sync().syncPendingChanges()
    expect(fake.calls.map(([method]) => method)).not.toContain('findLandedPage')
    expect(fake.count('Frisch')).toBe(1)
  })

  it('a page create whose lookup fails or waits puts the earlier doubt back unchanged (#1091)', async () => {
    const id = offlineMade(); const gate = fake.hold('createTask'); const push = sync().syncPendingChanges(); await reached(gate)
    gate.fail(); await push
    const doubt = tasks().task(id)?.pendingSync?.createUncertain
    expect(doubt).toEqual({ since: T0, at: T0, title: 'Frisch' })
    now += 30_000
    // Nothing found while the create may still land: the push waits, the doubt keeps its time
    await sync().syncPendingChanges()
    expect(tasks().task(id)?.pendingSync?.createUncertain).toEqual(doubt)
    const lookup = fake.hold('findLandedPage'); const retry = sync().syncPendingChanges(); await reached(lookup)
    lookup.fail(); await retry
    expect(tasks().task(id)?.pendingSync?.createUncertain).toEqual(doubt)
  })

  it('a refused page create takes its doubt back from the move made while it was on its way (#1091)', async () => {
    const id = offlineMade(); const gate = fake.hold('createTask'); const push = sync().syncPendingChanges(); await reached(gate)
    moveToLocal(id)
    expect(tasks().task(id)?.pendingMove?.fromCreateUncertain).toBeDefined()
    gate.refuse(); await push
    expect(tasks().task(id)?.pendingMove?.fromCreateUncertain).toBeUndefined()
    fake.calls.length = 0
    await sync().commitTaskMove(id)
    // Nothing to look up or wait for: the origin create made no page
    expect(fake.calls.map(([method]) => method)).not.toContain('findLandedPage')
    expect(tasks().task(id)?.pendingMove).toBeUndefined()
  })

  it.each(['release', 'refuse'] as const)('a move undone while the page create is on its way: the answer (%s) still resolves the doubt on the task (#1091)', async (outcome) => {
    const id = offlineMade(); const gate = fake.hold('createTask'); const push = sync().syncPendingChanges(); await reached(gate)
    const previous = moveToLocal(id)
    tasks().restoreMoveOrigin(id, previous)
    expect(tasks().task(id)?.pendingSync?.createUncertain).toBeDefined()
    gate[outcome](); await push
    expect(tasks().task(id)?.pendingSync?.createUncertain).toBeUndefined()
    expect(tasks().task(id)?.externalId === null).toBe(outcome === 'refuse')
  })

  it.each(['delete', 'move to Local'] as const)('a fetch while the page create is on its way hands no page to the %s made meanwhile (#1094 review)', async (action) => {
    const id = offlineMade(); const gate = fake.hold('createTask'); const push = sync().syncPendingChanges(); await reached(gate)
    if (action === 'delete') deleteTask(id); else moveToLocal(id)
    // A same-title page someone made in Notion meanwhile: the write-ahead doubt must not take it
    fake.page('Frisch', null, 'page-someone'); fetchNotion()
    const holder = action === 'delete' ? mapHelpers.get(tasks().pendingDeletes, id)?.task : tasks().task(id)
    expect(action === 'delete' ? holder?.externalId : holder?.pendingMove?.fromExternalId).toBeNull()
    gate.release(); await push
    if (action === 'delete') await closeDelete(id); else await sync().commitTaskMove(id)
    // The page the create made is removed, the foreign one stays
    expect(fake.pages.get('page-someone')?.trashed).toBe(false)
    expect(fake.count('Frisch')).toBe(1)
  })

  it('a delete that commits while the move\'s target create is on its way holds, then removes the page without a lookup (#1094 review)', async () => {
    tasks().addTask({ ...fake.board()[0]!, id: 'l1', source: 'local', externalId: null, title: 'Lokal', subtasks: undefined })
    tasks().reassignSource('l1', 'notion')
    const gate = fake.hold('createTask'); const commit = sync().commitTaskMove('l1'); await reached(gate)
    deleteTask('l1')
    expect(await closeDelete('l1')).toBe('queued')
    expect(fake.calls.map(([method]) => method)).not.toContain('findLandedPage')
    gate.release(); await commit
    expect(await sync().commitTaskDelete('l1')).toBe('committed')
    expect(fake.calls.map(([method]) => method)).not.toContain('findLandedPage')
    expect(fake.count('Lokal')).toBe(0)
  })

  it('a refused page create takes its doubt back from the pending delete made while it was on its way (#1091)', async () => {
    const id = offlineMade(); const gate = fake.hold('createTask'); const push = sync().syncPendingChanges(); await reached(gate)
    deleteTask(id)
    gate.refuse(); await push
    expect(mapHelpers.get(tasks().pendingDeletes, id)?.task.pendingSync?.createUncertain).toBeUndefined()
  })

  it('a page create that answered drops its doubt even when the push keeps the marker for the checklist (#1091)', async () => {
    const id = offlineMade()
    tasks().updateTask(id, { subtasks: [{ id: 'f-row', title: 'Teil', done: false }] })
    tasks().task(id)!.pendingSync!.subtasksHeld = []
    const rowGate = fake.hold('createSubItem'); const push = sync().syncPendingChanges(); await reached(rowGate)
    expect(tasks().task(id)?.externalId).not.toBeNull()
    expect(tasks().task(id)?.pendingSync?.createUncertain).toBeUndefined()
    rowGate.refuse(); await push
    expect(tasks().task(id)?.pendingSync?.createUncertain).toBeUndefined()
    // The same for a move's target create whose checklist step fails after it
    tasks().addTask({ ...fake.board()[0]!, id: 'l1', source: 'local', externalId: null, title: 'Lokal', subtasks: [{ id: 'l-row', title: 'Stück', done: false }] })
    tasks().reassignSource('l1', 'notion')
    const moveRowGate = fake.hold('createSubItem'); const commit = sync().commitTaskMove('l1'); await reached(moveRowGate)
    moveRowGate.refuse(); await commit
    expect(tasks().task('l1')?.externalId).not.toBeNull()
    expect(tasks().task('l1')?.pendingSync).toBeDefined()
    expect(tasks().task('l1')?.pendingSync?.createUncertain).toBeUndefined()
  })

  it('a fetch while a move\'s target create is on its way hands no page to the moving task (#1091)', async () => {
    tasks().addTask({ ...fake.board()[0]!, id: 'l1', source: 'local', externalId: null, title: 'Lokal', subtasks: undefined })
    tasks().reassignSource('l1', 'notion')
    // A same-title page someone made in Notion meanwhile
    later(); fake.page('Lokal', null, 'page-someone')
    const gate = fake.hold('createTask'); const commit = sync().commitTaskMove('l1'); await reached(gate)
    fetchNotion()
    expect(tasks().task('l1')?.externalId).toBeNull()
    gate.release(); await commit
    expect(tasks().task('l1')?.externalId).not.toBe('page-someone')
    expect(fake.count('Lokal')).toBe(2)
  })

  it('a task deleted while its move\'s target create is on its way: no page stays, the delete waits for nothing (#1091)', async () => {
    tasks().addTask({ ...fake.board()[0]!, id: 'l1', source: 'local', externalId: null, title: 'Lokal', subtasks: undefined })
    tasks().reassignSource('l1', 'notion')
    const gate = fake.hold('createTask'); const commit = sync().commitTaskMove('l1'); await reached(gate)
    deleteTask('l1')
    gate.release(); await commit
    const result = await closeDelete('l1')
    expect(result).toBe('committed')
    expect(fake.count('Lokal')).toBe(0)
  })

  it('a known failure of a move\'s target create or a restore\'s create leaves no doubt (#1091)', async () => {
    tasks().addTask({ ...fake.board()[0]!, id: 'l1', source: 'local', externalId: null, title: 'Lokal', subtasks: undefined })
    tasks().reassignSource('l1', 'notion')
    const moveGate = fake.hold('createTask'); const commit = sync().commitTaskMove('l1'); await reached(moveGate)
    moveGate.deny(); await commit
    expect(tasks().task('l1')?.pendingSync?.createUncertain).toBeUndefined()
    deleteTask(); await closeDelete(); goneForGood()
    const restoreGate = fake.hold('createTask'); const restore = restoreFromTrash(); await reached(restoreGate)
    restoreGate.refuse(); await restore.catch(() => undefined)
    expect(useTrashStore().entry('p1')?.createUncertain).toBeUndefined()
  })

  it('a restore after a trash entry took a landed page un-archives none of the old row pages (#1092)', async () => {
    await restoreCreateTaken()
    // The entry's rows name no page of the gone one any more
    expect(useTrashStore().entry('p1')?.task.subtasks?.map((row) => row.externalId)).toEqual([undefined])
    fake.calls.length = 0
    await restoreFromTrash()
    expect(fake.calls.filter(([method]) => method === 'unarchiveTask').map(([, id]) => id)).not.toContain('sub-1')
    // The restore pushes the rows at once (`runSync`); let it end
    await flush(); await sync().syncPendingChanges()
    expect(tasks().task('p1')?.subtasks?.map((row) => row.title)).toEqual(['Kartons'])
    expect(tasks().task('p1')?.subtasks?.[0]?.externalId).toBeDefined()
  })

  it('a sub task create whose lookup fails puts the earlier doubt back unchanged (#1084)', async () => {
    const gate = fake.hold('createSubItem'); const push = addRow(); await reached(gate)
    gate.lose(); await push
    const doubt = tasks().task('p1')?.pendingSync?.subtaskCreatesUncertain?.['s-new']
    expect(doubt).toEqual({ since: T0, at: T0, title: 'Neu' })
    now += 30_000
    const lookup = fake.hold('findLandedSubItem'); const retry = sync().syncPendingChanges(); await reached(lookup)
    lookup.fail(); await retry
    expect(tasks().task('p1')?.pendingSync?.subtaskCreatesUncertain?.['s-new']).toEqual(doubt)
  })
})
