import type { CatalogFixture } from '../useCatalog'
import { provideWhatsNewFixture } from '../whatsNewFixture'

/** The re-open when no version has Highlights (#1163): one muted line. */
const fixture: CatalogFixture = () => {
  provideWhatsNewFixture([])
  return {}
}
export default fixture
