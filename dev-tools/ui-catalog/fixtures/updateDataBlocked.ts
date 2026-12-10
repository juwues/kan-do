import type { CatalogFixture } from '../useCatalog'
import { provideUpdaterFixture } from '../updaterFixture'

/**
 * Rust refused to touch the app while the data folder is unavailable (#1163): the orange alert and the link to the data page.
 */
const fixture: CatalogFixture = () => {
  provideUpdaterFixture({ state: { installError: { kind: 'data_blocked', reason: 'folder-unavailable' } } })
  return {}
}
export default fixture
