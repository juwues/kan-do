import type { CatalogFixture } from '../useCatalog'
import { FIXTURE_RELEASES, provideWhatsNewFixture } from '../whatsNewFixture'

/** The Highlights of two versions since the last one seen (#1163), in the active locale. */
const fixture: CatalogFixture = ({ locale }) => {
  provideWhatsNewFixture(FIXTURE_RELEASES[locale === 'en' ? 'en' : 'de'])
  return {}
}
export default fixture
