import type { CatalogFixture } from '../useCatalog'
import { provideAppNavFixture } from '../appNavFixture'

/** A connected source that cannot sync (#1165): the status dot on ⋯ and its name saying so. */
const fixture: CatalogFixture = () => {
  provideAppNavFixture({ path: '/tasks', problem: true })
  return {}
}
export default fixture
