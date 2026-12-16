import type { CatalogFixture } from '../useCatalog'
import { fixtureIso, provideDataFolderFixture } from '../dataFolderFixture'

/**
 * The data file was changed on another device, built on this device's last save, and this device has no unsaved edits
 * (#1162): the modal collapses to "Neu laden".
 */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture({
    status: {
      status: 'conflict',
      conflict: {
        theirs: { readable: true, writtenAt: fixtureIso(12), writtenBy: 'f9e8d7-imac', taskCount: 44, schemaVersion: 1 },
        localChanges: false,
        theirsLacksMine: false,
        mineTaskCount: 42,
        autoReload: false,
      },
    },
  })
  return {}
}
export default fixture
