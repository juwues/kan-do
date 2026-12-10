import type { CatalogFixture } from '../useCatalog'
import { frontTask, gapItem } from '../columnItems'

/** BoardColumnItem: the gap of a card deleted inside its undo window, drain paused (host `board`). */
const fixture: CatalogFixture = () => ({ item: gapItem(frontTask()) })
export default fixture
