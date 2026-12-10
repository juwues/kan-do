/**
 * The items of a standard column's list as `BoardColumn` builds them (types/columnItem.ts), for the `/ui` samples of
 * BoardColumnItem (#1155): built from the sample board host's own demo board, so the card, the stack and the gap show real
 * demo tasks. Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { useTasksStore } from '~/store/tasks'
import type { ColumnItem } from '~/types/columnItem'
import type { DeletedGap } from '~/types/deletedGap'
import type { Task } from '~/types/task'
import { TaskStatus } from '~/types/taskStatus'

/** The topic whose Offen tasks make the sample stack (the one `topicStack` shows too). */
const STACK_TOPIC = 'Baustelle Müller'

/** The Offen task of the sample's demo board a lone card, and the gap, show. */
export function frontTask(): Task {
  return useTasksStore().tasksOpen[0]!
}

/** The members of the sample stack. */
export function stackTasks(): Task[] {
  return useTasksStore().tasksOpen.filter(task => task.topic === STACK_TOPIC)
}

export const cardItem = (task: Task): ColumnItem => ({
  kind: 'card', key: `card:${task.id}`, task, muted: false, itemIndex: 0, sortableIndex: 0,
  fromStack: undefined, stackPosition: undefined, stackIndex: undefined, stackSize: undefined, stackLabel: undefined,
})

export const stackItem = (tasks: Task[]): ColumnItem => ({
  kind: 'stack', key: `stack:${STACK_TOPIC}`, groupKey: STACK_TOPIC, label: STACK_TOPIC, tasks, muted: false, itemIndex: 0, sortableIndex: 0,
})

export const stackHeaderItem = (tasks: Task[]): ColumnItem => ({
  kind: 'stack-header', key: `stack-header:${STACK_TOPIC}`, groupKey: STACK_TOPIC, label: STACK_TOPIC, count: tasks.length, firstTask: tasks[0]!, itemIndex: 0,
})

/** The slot of a card deleted inside its undo window; paused, so the drain line stands still. */
export const gapItem = (task: Task): ColumnItem => {
  const gap: DeletedGap = { taskId: task.id, task, fromStatus: TaskStatus.Open, afterId: null, height: 72, state: 'open', paused: true, requestedAt: 0 }
  return { kind: 'gap', key: `gap:${task.id}`, gap, itemIndex: 0 }
}
