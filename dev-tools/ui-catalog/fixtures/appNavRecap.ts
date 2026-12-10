import type { CatalogFixture } from '../useCatalog'
import { provideAppNavFixture } from '../appNavFixture'

/** The new-day recap open (#1165): Rückblick and Statistik instead of Alle and Heute, Rückblick selected. */
const fixture: CatalogFixture = () => {
  provideAppNavFixture({ path: '/tasks', recap: true })
  return {}
}
export default fixture
