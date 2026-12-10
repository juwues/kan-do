import type { CatalogFixture } from '../useCatalog'
import { provideUpdaterFixture } from '../updaterFixture'

/**
 * The install runs (#1163): the button shows the download percent, the dialog cannot be closed.
 */
const fixture: CatalogFixture = () => {
  provideUpdaterFixture({ state: { installing: true, progress: { downloaded: 42_000_000, total: 100_000_000 } } })
  return {}
}
export default fixture
