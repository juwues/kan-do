import type { CatalogFixture } from '../useCatalog'
import { provideNotionSetupFixture } from '../notionSetupFixture'

/**
 * A connection that stopped working (#1163): the health store says broken, so the token step shows the repair notice.
 */
const fixture: CatalogFixture = () => {
  provideNotionSetupFixture({ broken: true })
  return {}
}
export default fixture
