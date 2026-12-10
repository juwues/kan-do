import type { CatalogFixture } from '../useCatalog'
import { provideNewCardFlowFixture } from '../newCardFlowFixture'

/** NewCardFlow on its topic step (#1164, host `board`): nothing is created or edited. */
const fixture: CatalogFixture = () => {
  provideNewCardFlowFixture({ step: 'topic', listOpen: true })
  return {}
}
export default fixture
