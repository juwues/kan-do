import type { CatalogFixture } from '../useCatalog'
import { stackHeaderItem, stackTasks } from '../columnItems'

/** BoardColumnItem: the header row of the expanded "Baustelle Müller" stack (host `board`). */
const fixture: CatalogFixture = () => ({ item: stackHeaderItem(stackTasks()) })
export default fixture
