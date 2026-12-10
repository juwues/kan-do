import type { CatalogFixture } from '../useCatalog'
import { provideAppNavFixture } from '../appNavFixture'

/** The app bar on Statistik (#1165): Statistik selected; the board's view trigger is gone. */
const fixture: CatalogFixture = () => {
  provideAppNavFixture({ path: '/statistics' })
  return {}
}
export default fixture
