// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// The contract of kan-do's Todoist calls (#1004): the real `@todoist/sdk` runs through `TodoistIntegration` against a
// stubbed `fetch`, and each test pins the request the SDK sends (method, path, query, body). `npm run test:contract`
// does not cover Todoist, so an SDK bump that changes an endpoint fails here, not at the user's board.

vi.mock('~/composables/useErrorHandler', () => ({
  useErrorHandler: () => ({ handleError: vi.fn() }),
}))

// eslint-disable-next-line import/first -- order-sensitive: mocks must be defined before importing SUT
import { TodoistIntegration, TodoistTimeoutError, TODOIST_TIMEOUT_MS } from '~/integrations/TodoistIntegration'
// eslint-disable-next-line import/first -- order-sensitive: mocks must be defined before importing SUT
import { TaskStatus } from '~/types/taskStatus'
// eslint-disable-next-line import/first -- order-sensitive: mocks must be defined before importing SUT
import type { Task } from '~/types/task'
// eslint-disable-next-line import/first -- order-sensitive: mocks must be defined before importing SUT
import { priorityToTodoist } from '~/lib/priority'

const NOW = '2026-12-03T08:00:00.000000Z'

/** A task as Todoist's API v1 sends it (snake case, the SDK converts it). */
const apiTask = (id: string, overrides: Record<string, unknown> = {}) => ({
  id, content: `Task ${id}`, description: '', checked: false, priority: 1, labels: [], project_id: 'p1', user_id: 'u1',
  section_id: null, parent_id: null, added_by_uid: 'u1', assigned_by_uid: null, responsible_uid: null, child_order: 1,
  day_order: 0, is_collapsed: false, is_deleted: false, added_at: NOW, updated_at: NOW, completed_at: null, due: null,
  deadline: null, duration: null, note_count: 0, ...overrides,
})

const apiProject = {
  id: 'p1', name: 'Büro', color: 'blue', child_order: 1, is_shared: false, is_favorite: false, inbox_project: false,
  parent_id: null, view_style: 'list', description: '', is_archived: false, is_deleted: false, is_collapsed: false,
  is_frozen: false, can_assign_tasks: false, default_order: 0, created_at: NOW, updated_at: NOW, public_access: false,
  access: { visibility: 'restricted', configuration: {} }, role: null,
}

interface SentRequest { method: string; path: string; query: Record<string, string>; body: unknown; headers: Headers }

/** Stubs the global `fetch` the integration's timeout fetch resolves lazily; `answer` returns the JSON body or a Response. */
function stubTodoist(answer: (request: SentRequest) => unknown) {
  const sent: SentRequest[] = []
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const body = typeof init?.body === 'string' && init.body !== '' ? JSON.parse(init.body) as unknown : undefined
    const request: SentRequest = {
      method: (init?.method ?? 'GET').toUpperCase(),
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      body,
      headers: new Headers(init?.headers),
    }
    sent.push(request)
    const reply = answer(request)
    if (reply instanceof Response) return reply
    return new Response(reply === undefined ? '' : JSON.stringify(reply), { status: 200, headers: { 'Content-Type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { sent, fetchMock }
}

const call = (request: SentRequest) => `${request.method} ${request.path}`

describe('TodoistIntegration over the real @todoist/sdk: the requests it sends (#1004)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  describe('fetchActiveBoardList', () => {
    let completedFails = false

    beforeEach(() => {
      completedFails = false
    })

    const board = () => stubTodoist((request) => {
      if (request.path === '/api/v1/labels') return { results: [{ id: 'l1', name: '25min', color: 'red', order: 1, is_favorite: false }], next_cursor: null }
      if (request.path === '/api/v1/projects') return { results: [apiProject], next_cursor: null }
      if (request.path === '/api/v1/tasks/completed/by_completion_date') {
        if (completedFails) return new Response('gone', { status: 410 })
        return { items: [apiTask('done-1', { checked: true, completed_at: NOW })], next_cursor: null }
      }
      if (request.path === '/api/v1/tasks') {
        return request.query.cursor === 'page-2'
          ? { results: [apiTask('open-2'), apiTask('sub-1', { parent_id: 'open-2' })], next_cursor: null }
          : { results: [apiTask('open-1', { labels: ['25min'] })], next_cursor: 'page-2' }
      }
      return new Response('not found', { status: 404 })
    })

    it('reads labels, projects, today\'s completed tasks and every page of open tasks, all as GET', async () => {
      const { sent } = board()
      const { tasks, doneTasksPartial } = await new TodoistIntegration('token-1').fetchActiveBoardList()

      expect(sent.map(call)).toEqual([
        'GET /api/v1/labels',
        'GET /api/v1/projects',
        'GET /api/v1/tasks/completed/by_completion_date',
        'GET /api/v1/tasks',
        'GET /api/v1/tasks',
      ])
      expect(sent[0]!.headers.get('Authorization')).toBe('Bearer token-1')
      const [completed, firstPage, secondPage] = sent.slice(2)
      expect(completed!.query).toMatchObject({ limit: '200' })
      expect(new Date(completed!.query.since!).getTime()).toBeLessThan(new Date(completed!.query.until!).getTime())
      expect(firstPage!.query).toEqual({ limit: '200' })
      expect(secondPage!.query).toEqual({ limit: '200', cursor: 'page-2' })

      expect(doneTasksPartial).toBe(false)
      expect(tasks.map(task => [task.externalId, task.status])).toEqual([
        ['done-1', TaskStatus.Done], ['open-1', TaskStatus.Open], ['open-2', TaskStatus.Open],
      ])
      expect(tasks.find(task => task.externalId === 'open-2')?.subtasks).toEqual([
        { id: 'sub-1', title: 'Task sub-1', done: false, externalId: 'sub-1' },
      ])
      expect(tasks.find(task => task.externalId === 'open-1')).toMatchObject({ timeBoxSeconds: 1500, topic: 'Büro' })
    })

    it('a failing completed-today read leaves the open tasks and says the list is partial', async () => {
      completedFails = true
      const { sent } = board()
      const { tasks, doneTasksPartial } = await new TodoistIntegration('token-1').fetchActiveBoardList()
      expect(doneTasksPartial).toBe(true)
      expect(tasks.map(task => task.externalId)).toEqual(['open-1', 'open-2'])
      expect(sent.filter(request => request.path === '/api/v1/tasks')).toHaveLength(2)
    })
  })

  describe('writes', () => {
    it('completeTask, reopenTask and deleteTask send close, reopen and DELETE for the Todoist id', async () => {
      const { sent } = stubTodoist(() => undefined)
      const todoist = new TodoistIntegration('token-1')
      await todoist.completeTask('t-1')
      await todoist.reopenTask('t-1')
      await todoist.deleteTask('t-1')
      expect(sent.map(call)).toEqual([
        'POST /api/v1/tasks/t-1/close',
        'POST /api/v1/tasks/t-1/reopen',
        'DELETE /api/v1/tasks/t-1',
      ])
    })

    it('createTask sends one Sync item_add due today with priority, time box label and project, keyed by the request id, then closes a done one (#1029)', async () => {
      const { sent } = stubTodoist((request) => {
        if (request.path === '/api/v1/projects') return { results: [apiProject], next_cursor: null }
        if (call(request) === 'POST /api/v1/sync') return { full_sync: true, sync_token: 'tok', sync_status: { 'req-9': 'ok' }, temp_id_mapping: { 'req-9': 'new-1' } }
        return undefined
      })
      const task: Task = {
        id: 'local-1', title: 'Bericht', notes: 'Kapitel 2', status: TaskStatus.Done, priority: 1, activity: null,
        timeBoxSeconds: 1500, timeSpentSeconds: 0, topic: 'Büro', topicColorCode: null, timerId: null,
        source: 'local', externalId: null,
      }
      const created = await new TodoistIntegration('token-1').createTask(task, 'req-9')

      expect(sent.map(call)).toEqual(['GET /api/v1/projects', 'POST /api/v1/sync', 'POST /api/v1/tasks/new-1/close'])
      expect(sent[1]!.body).toEqual({
        commands: [{
          type: 'item_add', uuid: 'req-9', temp_id: 'req-9',
          args: { content: 'Bericht', description: 'Kapitel 2', priority: priorityToTodoist(1), labels: ['25min'], project_id: 'p1', due: { string: 'today' } },
        }],
      })
      expect(created).toMatchObject({ id: 'new-1', externalId: 'new-1', source: 'todoist', status: TaskStatus.Done })
    })

    it('holdsTask reads the task: listed is true, a 404 is false (#1029)', async () => {
      const { sent } = stubTodoist((request) => (request.path.endsWith('/gone') ? new Response('{"error":"Task not found"}', { status: 404 }) : apiTask('t-1')))
      const todoist = new TodoistIntegration('token-1')
      await expect(todoist.holdsTask('t-1')).resolves.toBe(true)
      await expect(todoist.holdsTask('gone')).resolves.toBe(false)
      expect(sent.map(call)).toEqual(['GET /api/v1/tasks/t-1', 'GET /api/v1/tasks/gone'])
    })

    // #1028: Todoist ignores `X-Request-Id` on a REST create, so the create is a Sync API `item_add` whose `uuid` and
    // `temp_id` are the request id: a repeat of the same command is dropped and answers with the first create's id
    const syncAnswer = (uuid: string, status: unknown = 'ok', mapping: Record<string, string> = { [uuid]: 'row-1' }) => ({
      full_sync: true, sync_token: 'tok', sync_status: { [uuid]: status }, temp_id_mapping: mapping,
    })

    it('addSubtask sends one item_add with the request id as uuid and temp_id and resolves to the mapped id; updateSubtask posts title and order', async () => {
      const { sent } = stubTodoist((request) => (call(request) === 'POST /api/v1/sync' ? syncAnswer('req-1') : apiTask('row-1')))
      const todoist = new TodoistIntegration('token-1')
      await expect(todoist.addSubtask('p-1', { title: 'Schritt', order: 2, requestId: 'req-1' })).resolves.toBe('row-1')
      await todoist.updateSubtask('row-1', { title: 'Schritt 1', order: 3 })

      expect(sent.map(call)).toEqual(['POST /api/v1/sync', 'POST /api/v1/tasks/row-1'])
      expect(sent[0]!.body).toEqual({
        commands: [{ type: 'item_add', uuid: 'req-1', temp_id: 'req-1', args: { content: 'Schritt', parent_id: 'p-1', child_order: 2 } }],
      })
      // the SDK maps an update's `order` to `child_order` (as the SDK did before 24)
      expect(sent[1]!.body).toEqual({ content: 'Schritt 1', child_order: 3 })
    })

    it('addSubtask keeps a request id with a mixed-case uuid intact in the mapping lookup', async () => {
      const uuid = 'sub_AbC-9f'
      stubTodoist(() => syncAnswer(uuid))
      await expect(new TodoistIntegration('token-1').addSubtask('p-1', { title: 'Schritt', order: 1, requestId: uuid })).resolves.toBe('row-1')
    })

    it('addSubtask rejects a command Todoist refused, marked as refused (nothing was created)', async () => {
      stubTodoist(() => syncAnswer('req-1', { error: 'Item not found', error_code: 22, error_extra: {}, error_tag: 'ITEM_NOT_FOUND', http_code: 404 }, {}))
      const error = await new TodoistIntegration('token-1').addSubtask('p-1', { title: 'Schritt', order: 1, requestId: 'req-1' }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(Error)
      expect((error as { createRefused?: unknown }).createRefused).toBe(true)
    })

    it('addSubtask rejects an ok answer without a mapping for its temp_id, marked as refused, never resolving to an empty id', async () => {
      stubTodoist(() => syncAnswer('req-1', 'ok', {}))
      const error = await new TodoistIntegration('token-1').addSubtask('p-1', { title: 'Schritt', order: 1, requestId: 'req-1' }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(Error)
      expect((error as { createRefused?: unknown }).createRefused).toBe(true)
    })

    it('addSubtask rejects an HTTP failure without the refused mark (the outcome is unknown)', async () => {
      stubTodoist(() => new Response('bad gateway', { status: 502 }))
      const error = await new TodoistIntegration('token-1').addSubtask('p-1', { title: 'Schritt', order: 1, requestId: 'req-1' }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(Error)
      expect((error as { createRefused?: unknown }).createRefused).toBeUndefined()
    })
  })

  it('the timeout fetch (#159) still bounds an SDK request: a hung close fails with the timeout, once', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn((_input: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true })
    }))
    vi.stubGlobal('fetch', fetchMock)

    const closing = new TodoistIntegration('token-1').completeTask('t-1')
    const outcome = closing.then(() => 'resolved', (error: unknown) => error)
    await vi.advanceTimersByTimeAsync(TODOIST_TIMEOUT_MS + 1)

    const error = await outcome
    expect(error instanceof TodoistTimeoutError || (error instanceof Error && error.message.includes(`${TODOIST_TIMEOUT_MS}ms`))).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
