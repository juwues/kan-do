import type { CatalogFixture } from '../useCatalog'
import { useTasksStore } from '~/store/tasks'

/** The first task done today on the sample's demo board as the `task` prop (host `board`). */
const fixture: CatalogFixture = () => ({ task: useTasksStore().tasksDoneToday[0] })
export default fixture
