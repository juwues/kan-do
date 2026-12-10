import type { CatalogFixture } from '../useCatalog'
import { provideAppNavFixture } from '../appNavFixture'

/** The app bar on a page behind ⋯ (#1165): Einstellungen as the third segment of the pill, selected. */
const fixture: CatalogFixture = () => {
  provideAppNavFixture({ path: '/settings' })
  return {}
}
export default fixture
