import type { CatalogFixture } from '../useCatalog'
import { availableResult, provideUpdaterFixture } from '../updaterFixture'

/**
 * An update without Highlights in its manifest (#1163): "Du nutzt x." instead of the list.
 */
const fixture: CatalogFixture = () => {
  provideUpdaterFixture({ result: availableResult(null) })
  return {}
}
export default fixture
