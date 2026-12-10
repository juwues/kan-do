import type { CatalogFixture } from '../useCatalog'
import { provideDataFolderFixture } from '../dataFolderFixture'

/**
 * Export and import with only the Local source (#1162, host `board`): the web sentence without the token note. The data
 * folder is a fixture too, so a desktop dev window (which takes the data-folder path) never reads the real one.
 */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture()
  return {}
}
export default fixture
