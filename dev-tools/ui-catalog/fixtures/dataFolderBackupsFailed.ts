import type { CatalogFixture } from '../useCatalog'
import { provideDataFolderFixture } from '../dataFolderFixture'

/** The backup list could not be read (#1162): the error line with "Neu laden"; the daily backup failed too. */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture({ backupsLoad: 'error', status: { backupError: 'Keine Berechtigung' } })
  return {}
}
export default fixture
