import type { CatalogFixture } from '../useCatalog'
import { stackItem, stackTasks } from '../columnItems'

/** BoardColumnItem: a collapsed stack of the "Baustelle Müller" tasks (host `board`). */
const fixture: CatalogFixture = () => ({ item: stackItem(stackTasks()) })
export default fixture
