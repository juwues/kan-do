import type { CatalogFixture } from '../useCatalog'
import { CURRENT_SCHEMA_VERSION } from '~/utils/dataFile/envelope'
import { fixtureBackup, provideDataFolderFixture } from '../dataFolderFixture'

/**
 * Ten backups, newest first (#1162): eight show, "Alle 10 anzeigen" holds the rest; one from another device, one that
 * does not parse ("nicht lesbar"), one from a newer app version ("App aktualisieren").
 */
const fixture: CatalogFixture = () => {
  provideDataFolderFixture({
    backups: [
      fixtureBackup(60, 'manual'),
      fixtureBackup(6 * 60, 'daily'),
      fixtureBackup(26 * 60, 'pre-update', { schemaVersion: CURRENT_SCHEMA_VERSION + 1 }),
      fixtureBackup(30 * 60, 'daily', { ownDevice: false, device6: 'f9e8d7', taskCount: 38 }),
      fixtureBackup(2 * 24 * 60, 'conflict', { readable: false, taskCount: null, schemaVersion: null }),
      fixtureBackup(3 * 24 * 60, 'daily', { taskCount: 40 }),
      fixtureBackup(4 * 24 * 60, 'pre-restore', { taskCount: 37 }),
      fixtureBackup(5 * 24 * 60, 'daily', { taskCount: 35 }),
      fixtureBackup(6 * 24 * 60, 'daily', { taskCount: 33 }),
      fixtureBackup(7 * 24 * 60, 'daily', { taskCount: 31 }),
    ],
  })
  return {}
}
export default fixture
