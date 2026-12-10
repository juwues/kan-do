import type { CatalogFixture } from '../useCatalog'
import { provideDataFolderFixture } from '../dataFolderFixture'

/** The picker returned an empty folder (#1162): "Meine Daten hierher kopieren". `applyFolder` of the fixture does nothing. */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture()
  return {
    choice: { folder: '/Users/lea/Dropbox/Kan-do', info: { writable: true, existing: 'none', writtenAt: null, isCurrent: false } },
  }
}
export default fixture
