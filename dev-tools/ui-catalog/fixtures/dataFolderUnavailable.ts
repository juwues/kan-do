import type { CatalogFixture } from '../useCatalog'
import { provideDataFolderFixture } from '../dataFolderFixture'

/** The data folder is gone (an unmounted drive, #1162): the error-coloured sentence, the raw error line, "Erneut versuchen". */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture({ status: { status: 'folder-unavailable', error: 'No such file or directory (os error 2)' } })
  return {}
}
export default fixture
