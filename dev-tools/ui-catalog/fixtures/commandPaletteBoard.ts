import type { CatalogFixture } from '../useCatalog'
import { provideCommandPaletteFixture } from '../commandPaletteFixture'

/** The palette opened on the board with no card focused (#1164): the global groups. */
const fixture: CatalogFixture = ({ t }) => {
  provideCommandPaletteFixture({ t })
  return {}
}
export default fixture
