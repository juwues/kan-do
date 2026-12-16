import type { CatalogFixture } from '../useCatalog'
import { fixtureIso, provideDataFolderFixture } from '../dataFolderFixture'

/**
 * The data file was changed on another device while this one holds unsaved edits (#1162): the conflict notice, and the
 * conflict modal with both choices. The app's auto-open never fires from it (`useConflictAutoOpen` skips below a fixture).
 */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture({
    status: {
      status: 'conflict',
      conflict: {
        theirs: { readable: true, writtenAt: fixtureIso(12), writtenBy: 'f9e8d7-imac', taskCount: 44, schemaVersion: 1 },
        localChanges: true,
        theirsLacksMine: false,
        mineTaskCount: 42,
        autoReload: false,
      },
    },
  })
  return {}
}
export default fixture
