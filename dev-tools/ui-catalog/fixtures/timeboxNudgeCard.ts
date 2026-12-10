import { watch } from 'vue'
import type { CatalogFixture } from '../useCatalog'
import { useBoardStore } from '~/store/board'
import { useTasksStore } from '~/store/tasks'

/**
 * TaskTimeboxNudge: the Jetzt card of the sample's demo board without a timebox, and the nudge asked for it (host `board`: the sample's own
 * stores). The layer ends itself after an answer, an Escape or its countdown (held at its start, CatalogSample); a sample keeps it up: the
 * answer is forgotten and the question asked again, so it can be tried out as often as one likes. Returns `{ task, layer }` for the card-layer scene.
 */
const fixture: CatalogFixture = () => {
  const tasks = useTasksStore()
  const board = useBoardStore()
  const task = tasks.tasksProgress[0]!
  tasks.updateTask(task.id, { timeBoxSeconds: null })
  board.startTimeboxNudge(task.id)
  // flush `post`: the layer's own watchers see the nudge end first (a chip's picked state resets only when `active` really turns false), then it is asked again
  watch(() => board.timeboxNudgeTaskId, (id) => {
    if (id !== null) return
    tasks.updateTask(task.id, { timeBoxSeconds: null })
    board.timeboxNudgeTaskId = task.id
  }, { flush: 'post' })
  return { task, layer: { task } }
}
export default fixture
