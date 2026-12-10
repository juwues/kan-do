import type { CatalogFixture } from '../useCatalog'
import { provideNewDayRecapFixture } from '../newDayRecapFixture'

/** Yesterday's demo board (#1164): what got done and what is still open, both decks. */
const fixture: CatalogFixture = () => {
  provideNewDayRecapFixture()
  return {}
}
export default fixture
