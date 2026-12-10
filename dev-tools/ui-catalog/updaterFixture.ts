/**
 * @module updaterFixture
 * @description The updater fixture of the `/ui` catalog (#1163): an `AppUpdater` (the return type of `useAppUpdater`)
 * built from a fixed state, provided under `UPDATER_OVERRIDE_KEY` to the sample below it. `UpdateDialog` renders from it
 * on the web, never from the real updater, its plugin or the Keychain.
 * @responsibility
 * - Derive `update` and `percent` with the app's own `updaterViews`, so a sample shows exactly what the app would for that state
 * - Keep every action inert: no `invoke`, no `listen`, no `useDataFolder().flushNow()`, no toast; a check or install resolves without doing anything
 * - Call inside a component setup only (a fixture runs in the sample's setup): `provide` needs one
 *
 * Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { provide, reactive } from 'vue'
import { UPDATER_OVERRIDE_KEY, updaterViews, type AppUpdater, type UpdaterState } from '~/composables/useAppUpdater'
import type { UpdateCheckResult } from '~/types/updater'
import { fixtureIso } from './dataFolderFixture'

/** The running version of the fixture app and the one a check found. */
export const FIXTURE_CURRENT_VERSION = '0.26.0'
export const FIXTURE_NEW_VERSION = '0.27.0'

/** The Highlights of the new version as the manifest carries them: a release-notes file verbatim (`## Highlights`, `### de`, `### en`). */
export const FIXTURE_UPDATE_NOTES = [
  '## Highlights',
  '### de',
  '- **Ruhigere Leiste.** Der Schriftzug steht jetzt frei links neben der Navigation.',
  '- **Neue Aufgabe auf der Karte.** Du tippst den Titel und die Karte füllt sich Schritt für Schritt.',
  '### en',
  '- **Calmer bar.** The wordmark now stands on its own left of the navigation.',
  '- **Add a task on the card.** You type the title and the card fills in step by step.',
  '',
  '## Fixes',
  '- A stack stays inside its column in narrow windows.',
].join('\n')

export interface UpdaterFixture {
  /** The check result (default: an update with notes). */
  result?: UpdateCheckResult
  /** The state fields that differ from "an update was found, its dialog is open, nothing runs". */
  state?: Partial<UpdaterState>
}

/** An update found by the last check; `notes` is the release-notes text (null: none). */
export function availableResult(notes: string | null = FIXTURE_UPDATE_NOTES): UpdateCheckResult {
  return { status: 'available', currentVersion: FIXTURE_CURRENT_VERSION, version: FIXTURE_NEW_VERSION, notes, publishedAt: fixtureIso(60) }
}

const resolved = <T>(value: T) => async (..._args: unknown[]): Promise<T> => value
const nothing = (): void => {}

/** Builds the fixture's `AppUpdater` (exported for its tests; samples use `provideUpdaterFixture`). */
export function createUpdaterFixture(fixture: UpdaterFixture = {}): AppUpdater {
  const state: UpdaterState = reactive({
    appVersion: FIXTURE_CURRENT_VERSION,
    result: fixture.result ?? availableResult(),
    lastCheckedAt: fixtureIso(2),
    checking: false,
    installing: false,
    progress: null,
    installError: null,
    dialogOpen: true,
    toastShown: true,
    ...fixture.state,
  })
  return {
    state,
    available: true,
    ...updaterViews(state),
    loadVersion: resolved(undefined),
    hydrate: resolved(undefined),
    check: resolved(null),
    checkManually: resolved(undefined),
    install: resolved(undefined),
    openDialog: nothing,
    closeDialog: nothing,
    announceAvailable: nothing,
    announceUpToDate: nothing,
  }
}

/** Provides an updater fixture to the sample below the calling setup (a catalog fixture's body). */
export function provideUpdaterFixture(fixture: UpdaterFixture = {}): AppUpdater {
  const updater = createUpdaterFixture(fixture)
  provide(UPDATER_OVERRIDE_KEY, updater)
  return updater
}
