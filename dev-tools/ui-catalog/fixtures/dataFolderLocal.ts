import type { CatalogFixture } from '../useCatalog'
import { provideDataFolderFixture } from '../dataFolderFixture'

/** A healthy data file in a plain folder (#1162): no cloud line, no notice. */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture()
  return {}
}
export default fixture
