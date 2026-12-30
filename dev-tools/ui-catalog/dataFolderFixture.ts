/**
 * @module dataFolderFixture
 * @description The data-folder fixture of the `/ui` catalog (#1162): a `DataFolder` (the return type of `useDataFolder`)
 * built from a fixed status, provided under `DATA_FOLDER_OVERRIDE_KEY` to the sample below it. The desktop data parts
 * (DataBackupList, DataConflictCopies, LocalStorageDetails, DataStorageNotice, the data modals) render from it on the
 * web, never from the real data folder, its backups or the Keychain.
 * @responsibility
 * - Derive every read value with the app's own `dataFolderViews`, so a sample shows exactly what the app would for that status
 * - Keep every action inert: no `getDataBackend()`, no picker, no reload; a read resolves to "nothing changed"
 *   (`chooseFolder` null, `exportData` cancelled, `pickImport` cancelled), a write resolves without doing anything
 * - "Ausblenden" on the cloud notice hides the sample's own notice (its own flag), never the app's
 * - Call inside a component setup only (a fixture runs in the sample's setup): `provide` needs one
 *
 * Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { provide, reactive, ref } from 'vue'
import { toDataError } from '~/lib/dataBackendTauri'
import { emptyDataStatus } from '~/lib/dataStatus'
import { DATA_FOLDER_OVERRIDE_KEY, dataFolderViews, describeError, type BackupsLoad, type DataFolder, type DataFolderState } from '~/composables/useDataFolder'
import type { BackupEntry, DataStatusPayload } from '~/types/dataFile'
import { FIXTURE_NOW } from './fixtureData'

/** The fixture's data folder: a plain one in the user's documents. */
export const FIXTURE_FOLDER = '/Users/lea/Documents/Kan-do'
/** An iCloud Drive folder (the path macOS gives it), for the cloud line and the cloud notice. */
export const FIXTURE_CLOUD_FOLDER = '/Users/lea/Library/Mobile Documents/com~apple~CloudDocs/Kan-do'
const DEVICE = 'a1b2c3-macbook'

/** `FIXTURE_NOW` moved by whole minutes, as ISO time: every date of the data fixtures comes from here. */
export function fixtureIso(minutesBefore: number): string {
  return new Date(FIXTURE_NOW.getTime() - minutesBefore * 60_000).toISOString()
}

export interface DataFolderFixture {
  /** The status fields that differ from a healthy file in `FIXTURE_FOLDER`, saved a few minutes before `FIXTURE_NOW`. */
  status?: Partial<DataStatusPayload>
  backups?: BackupEntry[]
  backupsLoad?: BackupsLoad
}

const resolved = <T>(value: T) => async (..._args: unknown[]): Promise<T> => value

/** Builds the fixture's `DataFolder` (exported for its tests; samples use `provideDataFolderFixture`). */
export function createDataFolderFixture(fixture: DataFolderFixture = {}): DataFolder {
  const state: DataFolderState = reactive({
    ...emptyDataStatus(),
    available: true,
    status: 'ok',
    folder: FIXTURE_FOLDER,
    filePath: `${FIXTURE_FOLDER}/kan-do-data.json`,
    writtenAt: fixtureIso(4),
    schemaVersion: 1,
    deviceId: DEVICE,
    appVersion: '0.26.0',
    ...fixture.status,
  })
  const backups = reactive({ load: fixture.backupsLoad ?? 'ready', items: fixture.backups ?? [] })
  const dismissed = ref(false)
  return {
    ...dataFolderViews(state, backups, dismissed),
    dismissCloudNotice: () => { dismissed.value = true },
    chooseFolder: resolved(null),
    lookUpICloud: resolved({ kind: 'off' as const }),
    applyFolder: resolved(undefined),
    startFresh: resolved(undefined),
    revealInFinder: resolved(undefined),
    flushNow: resolved(undefined),
    refresh: resolved(undefined),
    refreshBackups: resolved(undefined),
    backupNow: resolved(''),
    restore: resolved(undefined),
    resolveConflict: resolved(undefined),
    retry: resolved(undefined),
    fileToBackups: resolved(undefined),
    exportData: resolved('cancelled' as const),
    pickImport: resolved({ kind: 'cancelled' as const }),
    applyImport: resolved(undefined),
    toDataError,
    describeError,
  }
}

/** Provides a data-folder fixture to the sample below the calling setup (a catalog fixture's body). */
export function provideDataFolderFixture(fixture: DataFolderFixture = {}): DataFolder {
  const folder = createDataFolderFixture(fixture)
  provide(DATA_FOLDER_OVERRIDE_KEY, folder)
  return folder
}

/** A backup of the fixture's folder, `minutesBefore` `FIXTURE_NOW`. */
export function fixtureBackup(minutesBefore: number, kind: BackupEntry['kind'], extra: Partial<BackupEntry> = {}): BackupEntry {
  const ts = fixtureIso(minutesBefore)
  return {
    name: `kan-do-data.${ts.replace(/[:.]/g, '-')}.${kind}.json`,
    kind,
    ts,
    device6: 'a1b2c3',
    ownDevice: true,
    taskCount: 42,
    schemaVersion: 1,
    readable: true,
    ...extra,
  }
}
