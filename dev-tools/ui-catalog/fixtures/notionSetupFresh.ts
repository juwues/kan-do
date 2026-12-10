import type { CatalogFixture } from '../useCatalog'
import { provideNotionSetupFixture } from '../notionSetupFixture'

/**
 * A first setup (#1163): no stored connection, the fixture client for every read; board host only.
 */
const fixture: CatalogFixture = () => {
  provideNotionSetupFixture({})
  return {}
}
export default fixture
