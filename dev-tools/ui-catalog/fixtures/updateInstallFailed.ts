import type { CatalogFixture } from '../useCatalog'
import { provideUpdaterFixture } from '../updaterFixture'

/**
 * The install failed (#1163): the raspberry alert and "Erneut versuchen".
 */
const fixture: CatalogFixture = () => {
  provideUpdaterFixture({ state: { installError: { kind: 'install_failed' } } })
  return {}
}
export default fixture
