import type { CatalogFixture } from '../useCatalog'
import { fixtureRecapSnapshot, provideNewDayRecapFixture } from '../newDayRecapFixture'

/** Yesterday's demo board with nothing left open (#1164): only the done deck, no switcher on a phone. */
const fixture: CatalogFixture = () => {
  provideNewDayRecapFixture(fixtureRecapSnapshot({ allDone: true }))
  return {}
}
export default fixture
