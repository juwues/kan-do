import type { CatalogFixture } from '../useCatalog'
import { fixtureIso, provideDataFolderFixture } from '../dataFolderFixture'

/**
 * Another device wrote the data file without this device's last save (#1278: it built on an older version, and the sync
 * client let its write win). No unsaved edits, yet this version holds what the other lacks: both choices.
 */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture({
    status: {
      status: 'conflict',
      conflict: {
        theirs: { readable: true, writtenAt: fixtureIso(12), writtenBy: 'f9e8d7-pixel', taskCount: 40, schemaVersion: 2 },
        localChanges: false,
        theirsLacksMine: true,
        mineTaskCount: 46,
        autoReload: false,
      },
    },
  })
  return {}
}
export default fixture
