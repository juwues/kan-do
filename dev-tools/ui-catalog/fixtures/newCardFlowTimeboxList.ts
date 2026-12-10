import type { CatalogFixture } from '../useCatalog'
import { provideNewCardFlowFixture } from '../newCardFlowFixture'
import { useTasksStore } from '~/store/tasks'

/** NewCardFlow on its timebox step (#1164, host `board`): nothing is created or edited. */
const fixture: CatalogFixture = () => {
  const topic = useTasksStore().tasks.find(task => task.topic)?.topic ?? null
  provideNewCardFlowFixture({ step: 'timebox', topic, listOpen: true })
  return {}
}
export default fixture
