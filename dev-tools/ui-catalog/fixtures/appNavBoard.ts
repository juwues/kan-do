import type { CatalogFixture } from '../useCatalog'
import { provideAppNavFixture } from '../appNavFixture'

/** The app bar on the board (#1165): Alle and Heute, Heute selected, the view trigger beside the bar (fixture route /tasks). */
const fixture: CatalogFixture = () => {
  provideAppNavFixture({ path: '/tasks' })
  return {}
}
export default fixture
