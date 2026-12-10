import type { CatalogFixture } from '../useCatalog'
import { fixtureIso, provideDataFolderFixture } from '../dataFolderFixture'

/** The picker returned a folder that already holds data (#1162): use it or replace it with mine, a radio choice. */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture()
  return {
    choice: { folder: '/Users/lea/Dropbox/Kan-do', info: { writable: true, existing: 'valid', writtenAt: fixtureIso(3 * 24 * 60), isCurrent: false } },
  }
}
export default fixture
