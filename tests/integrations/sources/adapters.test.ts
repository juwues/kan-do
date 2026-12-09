// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { TaskStatus } from '~/types/taskStatus'
import type { Task } from '~/types/task'
import type { NotionIntegration } from '~/integrations/NotionIntegration'

const todoist = {
  createTask: vi.fn(),
  getActiveBoardTasks: vi.fn(),
  fetchActiveBoardTasks: vi.fn(),
  fetchActiveBoardList: vi.fn(),
  completeTask: vi.fn(),
  reopenTask: vi.fn(),
  deleteTask: vi.fn(),
  addSubtask: vi.fn(),
  updateSubtask: vi.fn(),
}
vi.mock('~/integrations/TodoistIntegration', () => ({
  TodoistIntegration: vi.fn().mockImplementation(function () {
    return todoist
  }),
}))

/* eslint-disable import/first -- order-sensitive: the mock must be registered before the adapter is imported */
import { LocalSource } from '~/integrations/sources/LocalSource'
import { NotionSource } from '~/integrations/sources/NotionSource'
import { TodoistSource } from '~/integrations/sources/TodoistSource'
import { SourceNotConfiguredError } from '~/integrations/sources/types'
import { CreateLookupError, CreateWaitingError, createOutcomeUnknown } from '~/lib/integrationHealth'
/* eslint-enable import/first */

const task = (overrides: Partial<Task> = {}): Task => ({
  id: 't1', source: 'notion', externalId: 'page-1', title: 'T', status: TaskStatus.Open, activity: null,
  topic: null, topicColorCode: null, priority: 1, notes: null, timeBoxSeconds: null, timeSpentSeconds: 0, timerId: null,
  ...overrides,
})

describe('LocalSource', () => {
  it('fetches the Local tasks it is given, writes nothing upstream and is always healthy', async () => {
    const local = new LocalSource(() => [task({ id: 'l1', source: 'local', externalId: null })])
    expect((await local.fetchActive()).map((t) => t.id)).toEqual(['l1'])
    expect(await local.update()).toBeNull()
    await expect(local.remove()).resolves.toBeUndefined()
    const trashed = task({ source: 'local', externalId: null })
    expect(await local.restore(trashed)).toBe(trashed)
    expect(local.isConfigured()).toBe(true)
    expect(local.health()).toBe('healthy')
    expect(local.syncsTime).toBe(false)
    expect(local.archivesAsStatus()).toBe(false)
  })

  it('creates a Local task with a generated id and no externalId', async () => {
    const created = await new LocalSource(() => []).create({ title: 'New', status: TaskStatus.Open })
    expect(created).toMatchObject({ source: 'local', externalId: null, title: 'New', status: TaskStatus.Open })
    expect(created.id).toMatch(/^local_/)
  })

  it('keeps the activity of the draft (the guided new card asks for it, #649)', async () => {
    const created = await new LocalSource(() => []).create({ title: 'New', status: TaskStatus.Open, activity: 'Planung' })
    expect(created.activity).toBe('Planung')
    expect((await new LocalSource(() => []).create({ title: 'New', status: TaskStatus.Open })).activity).toBeNull()
  })

  it('create gives a task without a priority Normal, and keeps a chosen one (#653)', async () => {
    const local = new LocalSource(() => [])
    expect((await local.create({ title: 'New', status: TaskStatus.Open })).priority).toBe(2)
    expect((await local.create({ title: 'New', status: TaskStatus.Open, priority: 0 })).priority).toBe(2)
    expect((await local.create({ title: 'New', status: TaskStatus.Open, priority: 1 })).priority).toBe(1)
  })
})

describe('NotionSource', () => {
  const integration = {
    fetchActiveBoardTasks: vi.fn(),
    createTask: vi.fn(),
    updateTask: vi.fn(),
    archiveTask: vi.fn(),
    unarchiveTask: vi.fn(),
    findLandedPage: vi.fn(),
  }
  let configured: boolean
  let dataSource: boolean
  let archive: string | null
  const notPlannedStatus: string | null = null
  const limitReports: boolean[] = []
  const build = () => new NotionSource({
    isConfigured: () => configured,
    ensureDataSource: async () => dataSource,
    createInstance: () => integration as unknown as NotionIntegration,
    archiveStatus: () => archive,
    notPlannedStatus: () => notPlannedStatus,
    onNotPlannedLimit: (limited) => { limitReports.push(limited) },
    health: () => 'offline',
  })

  beforeEach(() => {
    Object.values(integration).forEach((fn) => fn.mockReset())
    configured = true
    dataSource = true
    archive = null
  })

  it('fetches through the throwing variant so a failure is not an empty list', async () => {
    integration.fetchActiveBoardTasks.mockResolvedValue([task()])
    expect(await build().fetchActive()).toHaveLength(1)

    integration.fetchActiveBoardTasks.mockRejectedValue(new Error('boom'))
    await expect(build().fetchActive()).rejects.toThrow('boom')
  })

  it('the list says for which "not planned" statuses it is a part (#357: Notion caps them), and the limit is reported', async () => {
    integration.fetchActiveBoardTasks.mockResolvedValue([task()])
    const capped = Object.assign(Object.create(integration), { notPlannedPartial: ['Backlog'], notPlannedLimited: true, listReadInParts: true })
    const source = new NotionSource({
      isConfigured: () => true, ensureDataSource: async () => true, createInstance: () => capped as unknown as NotionIntegration,
      archiveStatus: () => null, notPlannedStatus: () => 'Backlog', onNotPlannedLimit: (limited) => { limitReports.push(limited) }, health: () => 'healthy',
    })
    limitReports.length = 0
    const list = await source.fetchActiveList()
    expect(list.tasks).toHaveLength(1)
    expect(list.partialNotPlanned).toEqual(['Backlog'])
    expect(list.readInParts).toBe(true)
    expect(limitReports).toEqual([true])
  })

  it('the list names the pages it holds as rows of a task it does not list (#1073: sub-items of an archived parent); none: no field', async () => {
    integration.fetchActiveBoardTasks.mockResolvedValue([task()])
    const withOffBoard = Object.assign(Object.create(integration), { subItemsOffBoard: ['b1', 'b2'] })
    const source = new NotionSource({
      isConfigured: () => true, ensureDataSource: async () => true, createInstance: () => withOffBoard as unknown as NotionIntegration,
      archiveStatus: () => null, notPlannedStatus: () => null, health: () => 'healthy',
    })
    expect((await source.fetchActiveList()).rowsOffList).toEqual(['b1', 'b2'])
    expect(await build().fetchActiveList()).not.toHaveProperty('rowsOffList')
  })

  it('rejects with SourceNotConfiguredError when Notion is not set up, and with an error without a data source', async () => {
    configured = false
    await expect(build().fetchActive()).rejects.toBeInstanceOf(SourceNotConfiguredError)
    configured = true
    dataSource = false
    await expect(build().fetchActive()).rejects.toThrow('data source is not configured')
    expect(integration.fetchActiveBoardTasks).not.toHaveBeenCalled()
  })

  it('updates the task and resolves to what Notion holds afterwards', async () => {
    const synced = task({ title: 'Synced' })
    integration.updateTask.mockResolvedValue(synced)
    expect(await build().update(task())).toBe(synced)
    expect(integration.updateTask).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'page-1' }))
  })

  it('says it leaves the sub-item pages behind on remove (#1076): useTaskSync trashes them after the page', () => {
    expect(build().leavesSubtasksOnRemove).toBe(true)
  })

  it('archives the page by externalId on remove', async () => {
    await build().remove(task())
    expect(integration.archiveTask).toHaveBeenCalledWith('page-1')
  })

  it('refuses to write a Local task: it has no externalId', async () => {
    await expect(build().remove(task({ source: 'local', externalId: null }))).rejects.toThrow('has no externalId')
  })

  it('writes without calling Notion when it is not configured', async () => {
    configured = false
    await expect(build().update(task())).rejects.toMatchObject({ message: 'Notion integration is not properly configured' })
    expect(integration.updateTask).not.toHaveBeenCalled()
  })

  it('reports what it syncs: time, archive-as-status, health', () => {
    expect(build().syncsTime).toBe(true)
    expect(build().archivesAsStatus()).toBe(false)
    archive = 'Archive'
    expect(build().archivesAsStatus()).toBe(true)
    expect(build().health()).toBe('offline')
  })

  it('does not skip the archive write without a configuration, so it reports the missing setup (#340 review)', async () => {
    configured = false
    expect(build().archivesAsStatus()).toBe(true)
    await expect(build().update(task())).rejects.toBeInstanceOf(SourceNotConfiguredError)
  })

  it('creates through the integration', async () => {
    integration.createTask.mockResolvedValue(task({ id: 'new' }))
    expect((await build().create({ title: 'x' })).id).toBe('new')
  })

  describe('removeLanded (#538)', () => {
    const NOW = Date.parse('2026-11-19T10:10:00.000Z')
    const doubt = (at: number) => ({ since: at, at, title: 'Rückruf' })

    beforeEach(() => {
      vi.spyOn(Date, 'now').mockReturnValue(NOW)
    })
    afterEach(() => vi.restoreAllMocks())

    it('archives the page the lookup identifies, never adopting a claimed one', async () => {
      integration.findLandedPage.mockResolvedValue('landed')
      integration.archiveTask.mockResolvedValue(undefined)
      const claimed = new Set(['held'])
      await build().removeLanded(doubt(NOW - 60_000), { claimedExternalIds: claimed })
      expect(integration.findLandedPage).toHaveBeenCalledWith('Rückruf', NOW - 60_000, claimed)
      expect(integration.archiveTask).toHaveBeenCalledWith('landed')
    })

    it('finds nothing while the create may still land: waits, archives nothing', async () => {
      integration.findLandedPage.mockResolvedValue(null)
      await expect(build().removeLanded(doubt(NOW - 10_000), { claimedExternalIds: new Set() })).rejects.toBeInstanceOf(CreateWaitingError)
      expect(integration.archiveTask).not.toHaveBeenCalled()
    })

    it('finds nothing after the create can no longer land: resolves, archives nothing', async () => {
      integration.findLandedPage.mockResolvedValue(null)
      await expect(build().removeLanded(doubt(NOW - 3 * 60_000), { claimedExternalIds: new Set() })).resolves.toBeUndefined()
      expect(integration.archiveTask).not.toHaveBeenCalled()
    })

    it('a failed lookup rejects as a lookup error and archives nothing', async () => {
      integration.findLandedPage.mockRejectedValue(Object.assign(new Error('Bad Gateway'), { statusCode: 502 }))
      await expect(build().removeLanded(doubt(NOW - 3 * 60_000), { claimedExternalIds: new Set() })).rejects.toBeInstanceOf(CreateLookupError)
      expect(integration.archiveTask).not.toHaveBeenCalled()
    })

    it('a failed archive rejects as a lookup error, a page that is gone (404) counts as archived', async () => {
      integration.findLandedPage.mockResolvedValue('landed')
      integration.archiveTask.mockRejectedValueOnce(Object.assign(new Error('Too Many Requests'), { statusCode: 429 }))
      await expect(build().removeLanded(doubt(NOW), { claimedExternalIds: new Set() })).rejects.toBeInstanceOf(CreateLookupError)
      integration.archiveTask.mockRejectedValueOnce(Object.assign(new Error('Not found'), { statusCode: 404 }))
      await expect(build().removeLanded(doubt(NOW), { claimedExternalIds: new Set() })).resolves.toBeUndefined()
    })

    it('rejects as not configured without calling Notion', async () => {
      configured = false
      await expect(build().removeLanded(doubt(NOW), { claimedExternalIds: new Set() })).rejects.toBeInstanceOf(SourceNotConfiguredError)
      expect(integration.findLandedPage).not.toHaveBeenCalled()
    })
  })

  describe('restore (#422)', () => {
    it('un-archives the same page, writes the snapshot onto it and keeps id and externalId', async () => {
      integration.unarchiveTask.mockResolvedValue(undefined)
      integration.updateTask.mockResolvedValue(task({ title: 'As Notion holds it' }))
      const restored = await build().restore(task({ status: TaskStatus.Open }))
      expect(integration.unarchiveTask).toHaveBeenCalledWith('page-1')
      expect(integration.updateTask).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'page-1', status: TaskStatus.Open }))
      expect(integration.createTask).not.toHaveBeenCalled()
      expect(restored).toMatchObject({ id: 't1', externalId: 'page-1', source: 'notion' })
    })

    it('creates a new page when Notion no longer has the old one (404), the app id stays', async () => {
      integration.unarchiveTask.mockRejectedValue(Object.assign(new Error('Not found'), { statusCode: 404 }))
      integration.createTask.mockResolvedValue(task({ id: 'page-2', externalId: 'page-2' }))
      const restored = await build().restore(task())
      expect(integration.updateTask).not.toHaveBeenCalled()
      expect(restored).toMatchObject({ id: 't1', externalId: 'page-2' })
    })

    it('a 404 from the write after a successful un-archive rejects: no second page', async () => {
      integration.unarchiveTask.mockResolvedValue(undefined)
      integration.updateTask.mockRejectedValue(Object.assign(new Error('Not found'), { statusCode: 404 }))
      await expect(build().restore(task())).rejects.toThrow('Not found')
      expect(integration.createTask).not.toHaveBeenCalled()
    })

    it('any other failure rejects without creating a second page', async () => {
      integration.unarchiveTask.mockRejectedValue(Object.assign(new Error('Bad Gateway'), { statusCode: 502 }))
      await expect(build().restore(task())).rejects.toThrow('Bad Gateway')
      expect(integration.createTask).not.toHaveBeenCalled()
    })

    describe('with a create in doubt (#535)', () => {
      const NOW = Date.parse('2026-11-19T10:10:00.000Z')
      const doubt = (at: number) => ({ since: at, at, title: 'T' })
      const gone = () => integration.unarchiveTask.mockRejectedValue(Object.assign(new Error('Not found'), { statusCode: 404 }))
      beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(NOW) })
      afterEach(() => vi.restoreAllMocks())

      it('looks the page up before it creates, adopts it and writes the snapshot onto it', async () => {
        gone()
        integration.findLandedPage.mockResolvedValue('landed')
        integration.updateTask.mockImplementation(async (t: Task) => t)
        const claimed = new Set(['held'])
        const restored = await build().restore(task(), { claimedExternalIds: claimed, createUncertain: doubt(NOW - 60_000) })
        expect(integration.findLandedPage).toHaveBeenCalledWith('T', NOW - 60_000, claimed)
        expect(integration.createTask).not.toHaveBeenCalled()
        expect(integration.updateTask).toHaveBeenCalledWith(expect.objectContaining({ externalId: 'landed' }))
        expect(restored).toMatchObject({ id: 't1', externalId: 'landed', source: 'notion' })
      })

      it('finds nothing while the first create may still land: waits and creates nothing', async () => {
        gone()
        integration.findLandedPage.mockResolvedValue(null)
        await expect(build().restore(task(), { claimedExternalIds: new Set(), createUncertain: doubt(NOW - 10_000) })).rejects.toBeInstanceOf(CreateWaitingError)
        expect(integration.createTask).not.toHaveBeenCalled()
      })

      it('finds nothing after the wait: creates the page', async () => {
        gone()
        integration.findLandedPage.mockResolvedValue(null)
        integration.createTask.mockResolvedValue(task({ id: 'page-2', externalId: 'page-2' }))
        const restored = await build().restore(task(), { claimedExternalIds: new Set(), createUncertain: doubt(NOW - 3 * 60_000) })
        expect(integration.createTask).toHaveBeenCalledTimes(1)
        expect(restored).toMatchObject({ id: 't1', externalId: 'page-2' })
      })

      it('a failed lookup creates nothing', async () => {
        gone()
        integration.findLandedPage.mockRejectedValue(new Error('boom'))
        await expect(build().restore(task(), { claimedExternalIds: new Set(), createUncertain: doubt(NOW - 3 * 60_000) })).rejects.toBeInstanceOf(CreateLookupError)
        expect(integration.createTask).not.toHaveBeenCalled()
      })

      it('a restore without a doubt creates directly, no lookup (task never created included)', async () => {
        integration.createTask.mockResolvedValue(task({ id: 'page-2', externalId: 'page-2' }))
        await build().restore(task({ externalId: null }), { claimedExternalIds: new Set() })
        expect(integration.findLandedPage).not.toHaveBeenCalled()
        expect(integration.unarchiveTask).not.toHaveBeenCalled()
        expect(integration.createTask).toHaveBeenCalledTimes(1)
      })

      it('only the create request is an unknown outcome: a failed un-archive or write is not (no create was sent)', async () => {
        integration.unarchiveTask.mockRejectedValue(Object.assign(new Error('Network error'), { statusCode: 0 }))
        const unarchive = await build().restore(task()).catch((e: unknown) => e)
        expect(createOutcomeUnknown(unarchive)).toBe(false)
        integration.unarchiveTask.mockResolvedValue(undefined)
        integration.updateTask.mockRejectedValue(Object.assign(new Error('Gateway Timeout'), { statusCode: 504 }))
        const write = await build().restore(task()).catch((e: unknown) => e)
        expect(createOutcomeUnknown(write)).toBe(false)
        gone()
        integration.createTask.mockRejectedValue(Object.assign(new Error('Network error'), { statusCode: 0 }))
        const create = await build().restore(task()).catch((e: unknown) => e)
        expect(createOutcomeUnknown(create)).toBe(true)
      })
    })

    it('rejects as not configured without calling Notion', async () => {
      configured = false
      await expect(build().restore(task())).rejects.toBeInstanceOf(SourceNotConfiguredError)
    })
  })
})

describe('TodoistSource', () => {
  let token: string | null
  const build = () => new TodoistSource({ apiToken: () => token, health: () => 'healthy' })

  beforeEach(() => {
    Object.values(todoist).forEach((fn) => fn.mockReset())
    todoist.completeTask.mockResolvedValue(undefined)
    todoist.reopenTask.mockResolvedValue(undefined)
    todoist.deleteTask.mockResolvedValue(undefined)
    token = 'token'
  })

  const todoistTask = (overrides: Partial<Task> = {}) => task({ source: 'todoist', externalId: 'td-1', ...overrides })

  it('fetchActiveList (#952) passes on whether the completed tasks and sub tasks may be incomplete; nothing is partial otherwise', async () => {
    todoist.fetchActiveBoardList.mockResolvedValue({ tasks: [todoistTask()], doneTasksPartial: true })
    await expect(build().fetchActiveList()).resolves.toEqual({ tasks: [todoistTask()], partialNotPlanned: [], doneTasksPartial: true })
    todoist.fetchActiveBoardList.mockResolvedValue({ tasks: [], doneTasksPartial: false })
    await expect(build().fetchActiveList()).resolves.toEqual({ tasks: [], partialNotPlanned: [], doneTasksPartial: false })
  })

  it('restore (#422) creates a new Todoist task: new externalId, the app id stays', async () => {
    todoist.createTask.mockResolvedValue(todoistTask({ id: 'td-9', externalId: 'td-9' }))
    const restored = await build().restore(todoistTask({ id: 'td-1' }), { claimedExternalIds: new Set(), requestId: 'req-1' })
    expect(todoist.createTask).toHaveBeenCalledWith(expect.objectContaining({ id: 'td-1', title: 'T' }), 'req-1', { confirmMapped: false })
    expect(restored).toMatchObject({ id: 'td-1', externalId: 'td-9', source: 'todoist' })
  })

  it('restore (#1029): a retry after a create in doubt asks the integration to confirm the mapped task; without a request id a new one is sent', async () => {
    todoist.createTask.mockResolvedValue(todoistTask({ id: 'td-9', externalId: 'td-9' }))
    const doubt = { since: 1, at: 1, title: 'T' }
    await build().restore(todoistTask(), { claimedExternalIds: new Set(), requestId: 'req-1', createUncertain: doubt })
    expect(todoist.createTask).toHaveBeenLastCalledWith(expect.anything(), 'req-1', { confirmMapped: true })
    await build().restore(todoistTask())
    await build().restore(todoistTask())
    const [first, second] = todoist.createTask.mock.calls.slice(-2).map((args) => args[1] as string)
    expect(first).toMatch(/\S/)
    expect(second).not.toBe(first)
  })

  it('restore of a task with sub tasks (#940): the rows lose their old ids and the marker says Todoist holds none', async () => {
    todoist.createTask.mockResolvedValue(todoistTask({ id: 'td-9', externalId: 'td-9' }))
    const restored = await build().restore(todoistTask({ subtasks: [{ id: 's1', title: 'Eins', done: true, externalId: 'old-1' }, { id: 's2', title: 'Zwei', done: false }] }))
    expect(restored.subtasks).toEqual([{ id: 's1', title: 'Eins', done: true }, { id: 's2', title: 'Zwei', done: false }])
    expect(restored.pendingSync).toMatchObject({ attempts: 0, lastError: null, upstreamDone: false, subtasksHeld: [] })
  })

  it('restore of a task without sub tasks leaves no marker and no list', async () => {
    todoist.createTask.mockResolvedValue(todoistTask({ id: 'td-9', externalId: 'td-9' }))
    const restored = await build().restore(todoistTask())
    expect(restored.pendingSync).toBeUndefined()
    expect(restored.subtasks).toBeUndefined()
  })

  it('sub task writes (#940): create under the parent\'s Todoist id, title and position as an update, done as close or reopen, delete', async () => {
    todoist.addSubtask.mockResolvedValue('c9')
    todoist.updateSubtask.mockResolvedValue(undefined)
    const source = build()
    expect(source.capabilities.subtasks).toBe(true)
    await expect(source.addSubtask(todoistTask({ id: 'app-id', externalId: 'td-1' }), { id: 's1', title: 'Eins', done: true }, 2, 'req-1')).resolves.toBe('c9')
    expect(todoist.addSubtask).toHaveBeenCalledWith('td-1', { title: 'Eins', order: 2, requestId: 'req-1' })
    await source.updateSubtask('c9', { title: 'Neu' })
    await source.updateSubtask('c9', { order: 1 })
    expect(todoist.updateSubtask.mock.calls).toEqual([['c9', { title: 'Neu' }], ['c9', { order: 1 }]])
    await source.updateSubtask('c9', { done: true })
    await source.updateSubtask('c9', { done: false })
    expect(todoist.completeTask).toHaveBeenCalledWith('c9')
    expect(todoist.reopenTask).toHaveBeenCalledWith('c9')
    expect(todoist.updateSubtask).toHaveBeenCalledTimes(2)
    await source.removeSubtask('c9')
    expect(todoist.deleteTask).toHaveBeenCalledWith('c9')
  })

  it('a sub task write without a token rejects as not configured and sends nothing', async () => {
    token = null
    await expect(build().addSubtask(todoistTask(), { id: 's1', title: 'Eins', done: false }, 1, 'req-1')).rejects.toBeInstanceOf(SourceNotConfiguredError)
    await expect(build().removeSubtask('c1')).rejects.toBeInstanceOf(SourceNotConfiguredError)
    expect(todoist.addSubtask).not.toHaveBeenCalled()
    expect(todoist.deleteTask).not.toHaveBeenCalled()
  })

  it('fetches through the integration it loads on the first call (#275), and passes a failure on', async () => {
    todoist.fetchActiveBoardTasks.mockResolvedValueOnce([todoistTask()])
    const source = build()
    expect((await source.fetchActive()).map((t) => t.externalId)).toEqual(['td-1'])
    todoist.fetchActiveBoardTasks.mockRejectedValueOnce(new Error('offline'))
    await expect(source.fetchActive()).rejects.toThrow('offline')
    todoist.fetchActiveBoardTasks.mockResolvedValueOnce([])
    expect(await source.fetchActive()).toEqual([])
  })

  it('restore of a done task (#781): completed by the create, no marker; held open, a marker that says so', async () => {
    const done = todoistTask({ id: 'td-1', status: TaskStatus.Done })
    todoist.createTask.mockResolvedValueOnce(todoistTask({ id: 'td-9', externalId: 'td-9', status: TaskStatus.Done }))
    const completed = await build().restore(done)
    expect(completed).toMatchObject({ status: TaskStatus.Done, externalId: 'td-9' })
    expect(completed.pendingSync).toBeUndefined()

    todoist.createTask.mockResolvedValueOnce(todoistTask({ id: 'td-8', externalId: 'td-8', status: TaskStatus.Open }))
    const heldOpen = await build().restore(done)
    expect(heldOpen).toMatchObject({ status: TaskStatus.Done, externalId: 'td-8', pendingSync: { attempts: 0, lastError: null, upstreamDone: false } })
  })

  it('restore (#422) rejects without a token', async () => {
    token = null
    await expect(build().restore(todoistTask())).rejects.toBeInstanceOf(SourceNotConfiguredError)
  })

  it('completes on Done, reopens when it left Done, and writes nothing otherwise', async () => {
    const source = build()
    expect(await source.update(todoistTask({ status: TaskStatus.Done }), { previousStatus: TaskStatus.Open })).toBeNull()
    expect(todoist.completeTask).toHaveBeenCalledWith('td-1')

    await source.update(todoistTask({ status: TaskStatus.Open }), { previousStatus: TaskStatus.Done })
    expect(todoist.reopenTask).toHaveBeenCalledWith('td-1')

    await source.update(todoistTask({ status: TaskStatus.Progress }), { previousStatus: TaskStatus.Open })
    expect(todoist.completeTask).toHaveBeenCalledTimes(1)
    expect(todoist.reopenTask).toHaveBeenCalledTimes(1)
  })

  it('removes the children with the task: no sub task removal of its own after a delete (#1076)', () => {
    expect('leavesSubtasksOnRemove' in build()).toBe(false)
  })

  it('completing the parent sends one close and nothing for its children: Todoist closes them with it (#940)', async () => {
    const subtasks = [
      { id: 's1', title: 'Eins', done: false, externalId: 'c1' }, { id: 's2', title: 'Zwei', done: true, externalId: 'c2' },
    ]
    const source = build()
    expect(source.closesSubtasksWithTask).toBe(true)
    await expect(source.update(todoistTask({ status: TaskStatus.Done, subtasks }), { previousStatus: TaskStatus.Open })).resolves.toBeNull()
    expect(todoist.completeTask.mock.calls).toEqual([['td-1']])
    expect(todoist.reopenTask).not.toHaveBeenCalled()
  })

  it('reopening the parent leaves the children alone (#940)', async () => {
    const subtasks = [{ id: 's1', title: 'Eins', done: false, externalId: 'c1' }]
    await build().update(todoistTask({ status: TaskStatus.Open, subtasks }), { previousStatus: TaskStatus.Done })
    expect(todoist.reopenTask.mock.calls).toEqual([['td-1']])
  })

  it.each([
    // task status, what Todoist holds, the write (#781: only a change of the done state writes)
    [TaskStatus.Done, TaskStatus.Open, 'complete'],
    [TaskStatus.Done, TaskStatus.Done, null],
    [TaskStatus.Done, undefined, null],
    [TaskStatus.Open, TaskStatus.Done, 'reopen'],
    [TaskStatus.Waiting, TaskStatus.Done, 'reopen'],
    [TaskStatus.Open, TaskStatus.Open, null],
    [TaskStatus.Open, undefined, null],
  ] as const)('a %s task Todoist holds as %s writes %s (#781)', async (status, held, write) => {
    const source = build()
    expect(await source.update(todoistTask({ status }), held === undefined ? {} : { previousStatus: held })).toBeNull()
    expect(todoist.completeTask).toHaveBeenCalledTimes(write === 'complete' ? 1 : 0)
    expect(todoist.reopenTask).toHaveBeenCalledTimes(write === 'reopen' ? 1 : 0)
  })

  it('a push of a done task Todoist holds as done still fails without a token, so the source stays broken', async () => {
    token = null
    await expect(build().update(todoistTask({ status: TaskStatus.Done }), { previousStatus: TaskStatus.Done })).rejects.toBeInstanceOf(SourceNotConfiguredError)
  })

  it('writes what the task said when the call was made, whatever it says once the integration has loaded (#275)', async () => {
    const source = build()
    // The live store object: a second move changes it while the first write still waits for the import
    const live = todoistTask({ status: TaskStatus.Done })
    const completing = source.update(live, { previousStatus: TaskStatus.Open })
    live.status = TaskStatus.Open
    const reopening = source.update(live, { previousStatus: TaskStatus.Done })
    live.status = TaskStatus.Done
    live.externalId = 'td-changed'
    await Promise.all([completing, reopening])
    expect(todoist.completeTask.mock.calls).toEqual([['td-1']])
    expect(todoist.reopenTask.mock.calls).toEqual([['td-1']])

    const removing = source.remove(live)
    live.externalId = 'td-later'
    await removing
    expect(todoist.deleteTask).toHaveBeenCalledWith('td-changed')
  })

  it('a token that goes away while a call is under way does not stop that call, the next call rejects', async () => {
    const source = build()
    const removing = source.remove(todoistTask())
    token = null
    await expect(removing).resolves.toBeUndefined()
    await expect(source.remove(todoistTask())).rejects.toBeInstanceOf(SourceNotConfiguredError)
    expect(todoist.deleteTask).toHaveBeenCalledTimes(1)
  })

  it('deletes by externalId on remove', async () => {
    await build().remove(todoistTask())
    expect(todoist.deleteTask).toHaveBeenCalledWith('td-1')
  })

  it('rejects with SourceNotConfiguredError without a token', async () => {
    token = ''
    const source = build()
    expect(source.isConfigured()).toBe(false)
    await expect(source.update(todoistTask({ status: TaskStatus.Done }))).rejects.toMatchObject({
      name: 'SourceNotConfiguredError', message: 'Todoist API token is not set',
    })
    await expect(source.fetchActive()).rejects.toBeInstanceOf(SourceNotConfiguredError)
  })

  it('does not create tasks yet and has no time field', async () => {
    await expect(build().create()).rejects.toThrow('not supported')
    expect(build().syncsTime).toBe(false)
  })
})
