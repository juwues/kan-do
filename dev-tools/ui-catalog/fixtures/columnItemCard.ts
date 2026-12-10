import type { CatalogFixture } from '../useCatalog'
import { cardItem, frontTask } from '../columnItems'

/** BoardColumnItem: a card item of the sample board's first Offen task (host `board`). */
const fixture: CatalogFixture = () => ({ item: cardItem(frontTask()) })
export default fixture
