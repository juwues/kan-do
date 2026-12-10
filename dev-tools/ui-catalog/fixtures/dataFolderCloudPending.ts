import type { CatalogFixture } from '../useCatalog'
import { FIXTURE_CLOUD_FOLDER, fixtureIso, provideDataFolderFixture } from '../dataFolderFixture'

/** iCloud has not uploaded the latest save after the grace (#1162): the neutral cloud notice with "Ausblenden". */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture({
    status: {
      folder: FIXTURE_CLOUD_FOLDER,
      filePath: `${FIXTURE_CLOUD_FOLDER}/kan-do-data.json`,
      cloudSync: { state: 'pending', message: null, since: fixtureIso(20), visible: true },
    },
  })
  return {}
}
export default fixture
