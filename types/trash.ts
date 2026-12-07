import type { CreateUncertain, Task } from '~/types/task'
import type { TaskStatus } from '~/types/taskStatus'
import type { CarryOverEntry } from '~/utils/carryOver'

/**
 * One deleted task in the trash (#422, ADR 015 addendum). kan-do owns the trash for every source: the
 * snapshot is what a restore re-creates, whatever the source did with its own copy (Notion archives the page,
 * Todoist deletes the task, Local has nothing upstream).
 */
export interface TrashEntry {
  /** The app-level id of the task (stable: a restore keeps it, also for Todoist where `externalId` is new). */
  taskId: string
  /** The task as it was at delete time, `timerId: null`. */
  task: Task
  /** When the undo window closed and the task moved into the trash (epoch ms). */
  deletedAt: number
  /** The column the task was in; a task from Jetzt is restored into Offen. */
  fromStatus: TaskStatus
  /** The carried-over counter the task had, put back on a restore. */
  carryOver: CarryOverEntry | null
  /**
   * A restore of this task created a page and ended with an unknown outcome (#535: a timeout, a network error, a 5xx):
   * the page may exist. The next restore looks for it first and uses it instead of creating a second one. Also noted
   * before every restore goes out (`beginRestoreCreate`, #1091), so a restore cut off by closing the app is looked up
   * after the restart. Absent: no restore create is in doubt (also on every entry stored before #535).
   */
  createUncertain?: CreateUncertain
  /**
   * The request id of this entry's restore create (#1029): stored before the create goes out and sent again by every
   * retry of it, so a source that runs one id once (Todoist: the Sync command's `uuid`) makes the task once after a lost
   * answer, also after a restart. Dropped when the source refused the create without making anything, and with the
   * doubt when a fetch hands the landed page to the entry. Absent: no attempt in flight (also on every entry stored
   * before #1029; a malformed value reads as none).
   */
  restoreRequestId?: string
}
