import type { CatalogFixture } from '../useCatalog'
import { fixtureIso, provideDataFolderFixture } from '../dataFolderFixture'

/** Two conflict copies a sync client left next to the data file (#1162): an iCloud one and a Dropbox one. */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture({
    status: {
      conflictCopies: [
        { name: 'kan-do-data 2.json', writtenAt: fixtureIso(3 * 60), writtenBy: 'f9e8d7-imac', taskCount: 41, schemaVersion: 1 },
        { name: "kan-do-data (Leas MacBook's conflicted copy 2026-11-08).json", writtenAt: fixtureIso(27 * 60), writtenBy: 'a1b2c3-macbook', taskCount: 39, schemaVersion: 1 },
      ],
    },
  })
  return {}
}
export default fixture
