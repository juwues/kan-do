import type { CatalogFixture } from '../useCatalog'
import { provideNewCardFlowFixture } from '../newCardFlowFixture'

/** NewCardFlow on its title step (#1164, host `board`): nothing is created or edited. */
const fixture: CatalogFixture = () => {
  provideNewCardFlowFixture({ step: 'title' })
  return {}
}
export default fixture
