import type { CatalogFixture } from '../useCatalog'
import { provideUpdaterFixture } from '../updaterFixture'

/**
 * An update was found and its notes list the Highlights (#1163): the dialog's resting state, "Später" and "Installieren und neu starten".
 */
const fixture: CatalogFixture = () => {
  provideUpdaterFixture()
  return {}
}
export default fixture
