import type { CatalogFixture } from '../useCatalog'
import { provideDataFolderFixture } from '../dataFolderFixture'

/** A healthy data folder without any backup yet (#1162): the empty note, no "last backup" line. */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture({ backups: [] })
  return {}
}
export default fixture
