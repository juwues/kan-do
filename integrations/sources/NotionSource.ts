/**
 * @module integrations/sources/NotionSource
 * @description Thin adapter over `NotionIntegration`. The class is created per call from the current
 * Notion config (`useNotionIntegration`), so a changed config is picked up without a new adapter.
 */
import type { CreateUncertain, PendingClear, Subtask, Task } from '~/types/task'
import type { IntegrationHealth } from '~/types/integration'
import type { NotionIntegration } from '~/integrations/NotionIntegration'
import { SOURCE_CAPABILITIES, externalIdOf, sourceCan, sourceSyncsTime } from '~/lib/taskSources'
import type { SourceCapabilities } from '~/types/taskSource'
import { CreateLookupError, CreateWaitingError } from '~/lib/integrationHealth'
import { createMayLandUntil } from '~/lib/createLookup'
import { SourceNotConfiguredError, type CreateContext, type FetchedTasks, type RestoreContext, type SubtaskCreateContext, type TaskSourceAdapter } from './types'

export interface NotionSourceDeps {
  isConfigured: () => boolean
  /** Resolves a missing data source selection for a legacy config; `false` when it cannot. */
  ensureDataSource: () => Promise<boolean>
  createInstance: () => NotionIntegration
  /** The Notion status an archived task is written as; `null` when none is mapped. */
  archiveStatus: () => string | null
  /** The Notion status a put-back is written as (#357: the first mapped "not planned" status); `null` when none is mapped. */
  notPlannedStatus: () => string | null
  /** Told after every fetch whether Notion holds more "not planned" pages than were loaded. */
  onNotPlannedLimit?: (limited: boolean) => void
  /** Told after a fetch that looked for Notion's sub-item relation (#949, choice open): its name, or `null` for none. */
  onSubItemRelation?: (name: string | null) => void
  /** Told after a fetch that read the schema with the choice open or no (#1061): per self relation, the board pages that would become rows. */
  onSubItemRows?: (rows: Record<string, string[]>) => void
  health: () => IntegrationHealth
}

const NOT_CONFIGURED = 'Notion integration is not properly configured'

export class NotionSource implements TaskSourceAdapter {
  readonly id = 'notion' as const
  readonly syncsTime = sourceSyncsTime('notion')
  /** A trashed parent leaves its sub-item pages open (#1076): `useTaskSync` trashes them after it. */
  readonly leavesSubtasksOnRemove = true
  /** Everything; sub tasks only once the user turned the connection's sub-items on (#949, `sourceCan`). */
  get capabilities(): SourceCapabilities {
    return { ...SOURCE_CAPABILITIES.notion!, subtasks: sourceCan('notion', 'subtasks') }
  }

  constructor(private readonly deps: NotionSourceDeps) {}

  isConfigured(): boolean {
    return this.deps.isConfigured()
  }

  private instance(): NotionIntegration {
    if (!this.deps.isConfigured()) throw new SourceNotConfiguredError('notion', NOT_CONFIGURED)
    return this.deps.createInstance()
  }

  async fetchActive(): Promise<Task[]> {
    return (await this.fetchActiveList()).tasks
  }

  /** The "not planned" pages are capped (#357): the list names the statuses it holds only in part. */
  async fetchActiveList(): Promise<FetchedTasks> {
    if (!this.deps.isConfigured()) throw new SourceNotConfiguredError('notion', NOT_CONFIGURED)
    if (!(await this.deps.ensureDataSource())) {
      throw new Error('Notion data source is not configured')
    }
    // One instance per fetch: what it says about its list belongs to this fetch alone
    const notion = this.deps.createInstance()
    const tasks = await notion.fetchActiveBoardTasks()
    this.deps.onNotPlannedLimit?.(notion.notPlannedLimited)
    if (notion.subItemRelationFound !== undefined) this.deps.onSubItemRelation?.(notion.subItemRelationFound)
    if (notion.subItemRowsByRelation !== undefined) this.deps.onSubItemRows?.(notion.subItemRowsByRelation)
    const rowsOffList = notion.subItemsOffBoard ?? []
    return { tasks, partialNotPlanned: notion.notPlannedPartial, readInParts: notion.listReadInParts, ...(rowsOffList.length > 0 ? { rowsOffList } : {}) }
  }

  /** Planning is written to Notion only once the user mapped a "not planned" status (#357). */
  notPlannedHold(): string | null {
    return this.deps.isConfigured() ? this.deps.notPlannedStatus() : null
  }

  timeHolding(): (seconds: number) => number {
    const notion = this.deps.createInstance()
    return (seconds) => notion.heldTimeSeconds(seconds)
  }

  async timeWritable(): Promise<boolean> {
    if (!this.deps.isConfigured()) return true
    return this.deps.createInstance().timeIsWritable()
  }

  async create(draft: Partial<Task>, ctx?: CreateContext): Promise<Task> {
    // `createInstance` rejects an unconfigured Notion with the localized setup error the add form shows
    const notion = this.deps.createInstance()
    // An earlier create ended with an unknown outcome (#528): the page may exist. Look for it first and adopt it; a
    // failed lookup rejects (the task stays queued), it never falls through to a create that could duplicate the page.
    const doubt = draft.externalId == null ? draft.pendingSync?.createUncertain : undefined
    if (doubt) {
      let pageId: string | null
      try {
        pageId = await notion.findLandedPage(doubt.title, doubt.since, ctx?.claimedExternalIds)
      } catch (error) {
        throw new CreateLookupError(error)
      }
      if (pageId !== null) {
        // The page holds the draft as it was sent; the task may have changed since, so its current state goes onto it
        let held: Task
        try {
          held = await notion.updateTask({ ...draft, externalId: pageId } as Task)
        } catch (error) {
          // No create was sent: the doubt (and the title it was made under) stays, so the next try finds the page again
          throw new CreateLookupError(error)
        }
        return { ...draft, ...held, id: draft.id ?? pageId, source: 'notion', externalId: pageId } as Task
      }
      // Nothing found, but a request that timed out in the browser can still be running at the proxy: it may land
      // after this lookup. Until the wait is over a create could make the second page.
      if (Date.now() < createMayLandUntil(doubt)) throw new CreateWaitingError()
    }
    return notion.createTask(draft)
  }

  /**
   * The page a create with an unknown outcome may have made belongs to a task the user deleted or moved away (#538):
   * the lookup of `create` finds it and it is archived. Nothing found proves nothing until the create can no longer
   * land (`createMayLandUntil`); a failed lookup or archive rejects, the caller keeps the delete or move queued.
   */
  async removeLanded(doubt: CreateUncertain, ctx: CreateContext): Promise<void> {
    const notion = this.instance()
    let pageId: string | null
    try {
      pageId = await notion.findLandedPage(doubt.title, doubt.since, ctx.claimedExternalIds)
    } catch (error) {
      throw new CreateLookupError(error)
    }
    if (pageId === null) {
      if (Date.now() < createMayLandUntil(doubt)) throw new CreateWaitingError()
      return
    }
    try {
      await notion.archiveTask(pageId)
    } catch (error) {
      // A page that is gone has reached the goal
      if ((error as { statusCode?: number } | null)?.statusCode === 404) return
      throw new CreateLookupError(error)
    }
  }

  async update(task: Task, change: { timeEdited?: boolean; clears?: readonly PendingClear[] } = {}): Promise<Task | null> {
    const passed = {
      ...(change.timeEdited ? { timeEdited: true } : {}),
      ...(change.clears && change.clears.length > 0 ? { clears: change.clears } : {}),
    }
    return Object.keys(passed).length > 0 ? this.instance().updateTask(task, passed) : this.instance().updateTask(task)
  }

  async remove(task: Task): Promise<void> {
    await this.instance().archiveTask(externalIdOf(task))
  }

  /**
   * Un-archives the task's page, then the pages of its sub task rows (#1076: the delete trashed them with it; Notion
   * gives the parent relation back on both sides once both are out of the trash, in the old order), and writes the
   * snapshot onto it (the page kept the properties of the last
   * upstream write, which may differ from the snapshot). A row page Notion no longer has (404) is skipped: the next fetch
   * drops that row. Any other row failure rejects without a create (`CreateLookupError`): the entry stays in the trash and
   * a retry un-archives again (a page out of the trash answers 200). A page Notion no longer has (404) is created anew, through
   * `create`: an earlier restore whose create ended with an unknown outcome (`ctx.createUncertain`, #535) finds the page
   * it may have made and uses it instead of making a second one. A failure of the un-archive or of the write is no
   * create (`CreateLookupError`: nothing was sent that could have made a page, the cause keeps the status).
   */
  async restore(task: Task, ctx?: RestoreContext): Promise<Task> {
    const notion = this.instance()
    if (task.externalId !== null) {
      let gone = false
      try {
        await notion.unarchiveTask(externalIdOf(task))
      } catch (error) {
        // Only the un-archive says "gone"; a 404 from the write below must not create a second page
        if ((error as { statusCode?: number } | null)?.statusCode !== 404) throw new CreateLookupError(error)
        gone = true
      }
      if (!gone) {
        for (const row of task.subtasks ?? []) {
          if (row.externalId === undefined) continue
          try {
            await notion.unarchiveTask(row.externalId)
          } catch (error) {
            if ((error as { statusCode?: number } | null)?.statusCode === 404) continue
            throw new CreateLookupError(error)
          }
        }
        let held: Task | null
        try {
          held = await notion.updateTask(task)
        } catch (error) {
          throw new CreateLookupError(error)
        }
        return { ...task, ...(held ?? {}), id: task.id, source: 'notion', externalId: task.externalId }
      }
    }
    const doubt = ctx?.createUncertain
    const draft: Partial<Task> = {
      ...task,
      externalId: null,
      ...(doubt ? { pendingSync: { since: doubt.since, attempts: 0, lastError: null, createUncertain: doubt } } : {}),
    }
    const created = await this.create(draft, ctx)
    return { ...task, ...created, id: task.id, source: 'notion', externalId: created.externalId ?? created.id }
  }

  /**
   * Sub task writes (#949): a row is a sub-item page of the task's page. An add creates the page with the parent
   * relation (Notion appends it; a following order write puts it in place), a title or done write changes the page
   * (done = the mapped Erledigt status, open = the mapped Offen status), a remove moves it to Notion's trash. Notion
   * takes no request id, so `requestId` is not sent: an earlier create of the row with an unknown outcome
   * (`ctx.createUncertain`, #1058; also one the app closed on before its answer, #1084) has its sub-item looked up first (`findLandedSubItem`) and adopted, renamed to the
   * row's title when it was sent under another; nothing found while it may still land waits (`CreateWaitingError`), a
   * failed lookup or rename rejects without a create (`CreateLookupError`).
   */
  async addSubtask(parent: Task, row: Subtask, _order: number, _requestId: string, ctx?: SubtaskCreateContext): Promise<string> {
    const notion = this.instance()
    const parentId = externalIdOf(parent)
    const doubt = ctx?.createUncertain
    if (doubt) {
      let pageId: string | null
      try {
        pageId = await notion.findLandedSubItem(parentId, doubt.title, doubt.since, ctx?.claimedExternalIds)
      } catch (error) {
        throw new CreateLookupError(error)
      }
      if (pageId !== null) {
        if (row.title !== doubt.title) {
          try {
            await notion.updateSubItem(pageId, { title: row.title })
          } catch (error) {
            // No create was sent: the doubt stays, so the next try finds the sub-item again
            throw new CreateLookupError(error)
          }
        }
        return pageId
      }
      if (Date.now() < createMayLandUntil(doubt)) throw new CreateWaitingError()
    }
    return notion.createSubItem(parentId, row.title)
  }

  async updateSubtask(externalId: string, change: { title?: string; done?: boolean; order?: number }): Promise<void> {
    const { title, done } = change
    if (title === undefined && done === undefined) return
    await this.instance().updateSubItem(externalId, { ...(title !== undefined ? { title } : {}), ...(done !== undefined ? { done } : {}) })
  }

  async removeSubtask(externalId: string): Promise<void> {
    await this.instance().archiveTask(externalId)
  }

  /**
   * A row deleted while its create was in doubt (#1065): the sub-item the lost create may have made is looked up by the
   * doubt (`findLandedSubItem`, the lookup of `addSubtask`) and moved to Notion's trash. Notion takes no request id, so a
   * create without a doubt (it answered, or failed with nothing made; every create is in doubt until then, #1084) leaves
   * nothing to identify. Nothing found waits while the create may still
   * land (`CreateWaitingError`); a failed lookup or archive rejects (`CreateLookupError`), an archive answered 404 is done.
   */
  async removeLandedSubtask(parent: Task, pending: { createUncertain?: CreateUncertain }, ctx: SubtaskCreateContext): Promise<void> {
    const doubt = pending.createUncertain
    if (!doubt) return
    const notion = this.instance()
    let pageId: string | null
    try {
      pageId = await notion.findLandedSubItem(externalIdOf(parent), doubt.title, doubt.since, ctx.claimedExternalIds)
    } catch (error) {
      throw new CreateLookupError(error)
    }
    if (pageId === null) {
      if (Date.now() < createMayLandUntil(doubt)) throw new CreateWaitingError()
      return
    }
    try {
      await notion.archiveTask(pageId)
    } catch (error) {
      if ((error as { statusCode?: number } | null)?.statusCode === 404) return
      throw new CreateLookupError(error)
    }
  }

  /** The order is the parent's sub-item relation (D6): one write. */
  async orderSubtasks(parent: Task, externalIds: readonly string[]): Promise<void> {
    await this.instance().orderSubItems(externalIdOf(parent), externalIds)
  }

  /** Without a configuration the mapping is unknown: answer yes, so the write fails once as not configured. */
  archivesAsStatus(): boolean {
    return !this.deps.isConfigured() || this.deps.archiveStatus() !== null
  }

  health(): IntegrationHealth {
    return this.deps.health()
  }
}
