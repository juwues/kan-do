import type { CatalogFixture } from '../useCatalog'
import { provideNotionSetupFixture } from '../notionSetupFixture'

/**
 * A stored connection (#1163): the token is known, so the wizard opens with the fixture's databases (setup) or at the mapping (settings).
 */
const fixture: CatalogFixture = () => {
  provideNotionSetupFixture({ configured: true })
  return {}
}
export default fixture
