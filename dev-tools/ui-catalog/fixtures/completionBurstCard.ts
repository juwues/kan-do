import type { CatalogFixture } from '../useCatalog'
import { useTasksStore } from '~/store/tasks'

/** TaskCompletionBurst: the first card of the sample's Erledigt column, which the burst flies out of (host `board`). Returns `{ task }` for the card-layer scene; the burst takes no props. */
const fixture: CatalogFixture = () => ({ task: useTasksStore().tasksDoneToday[0]! })
export default fixture
