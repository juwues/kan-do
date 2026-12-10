import type { CatalogFixture } from '../useCatalog'
import { FIXTURE_CLOUD_FOLDER, provideDataFolderFixture } from '../dataFolderFixture'

/** A healthy data file in an iCloud Drive folder, uploaded (#1162): the muted cloud line, no notice. */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture({
    status: {
      folder: FIXTURE_CLOUD_FOLDER,
      filePath: `${FIXTURE_CLOUD_FOLDER}/kan-do-data.json`,
      cloudSync: { state: 'uploaded', message: null, since: null, visible: false },
    },
  })
  return {}
}
export default fixture
