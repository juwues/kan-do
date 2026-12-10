import type { CatalogFixture } from '../useCatalog'
import { provideAddTargetFixture } from '../addTargetFixture'

/** Notion connected and the default (#1164): the switch offers Lokal and Notion, Notion marked "Standard". */
const fixture: CatalogFixture = () => {
  provideAddTargetFixture({ connected: ['notion'], default: 'notion' })
  return {}
}
export default fixture
