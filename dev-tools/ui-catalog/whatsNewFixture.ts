/**
 * @module whatsNewFixture
 * @description The What's new fixture of the `/ui` catalog (#1163): a `WhatsNew` (the return type of `useWhatsNew`) with
 * fixed release highlights, provided under `WHATS_NEW_OVERRIDE_KEY` to the sample below it. `WhatsNewDialog` renders from
 * it on the web, never from the bundled release notes, the last-seen version in `localStorage` or the toaster.
 * @responsibility
 * - Hold the open state and the entries of the sample alone; `close`, `openReopen` and `checkAfterUpdate` do nothing
 * - Pick the bullets of the active locale (`de` or `en`), like the app does for the bundled notes
 * - Call inside a component setup only (a fixture runs in the sample's setup): `provide` needs one
 *
 * Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { provide, reactive } from 'vue'
import { WHATS_NEW_OVERRIDE_KEY, type WhatsNew } from '~/composables/useWhatsNew'
import type { VersionNotes } from '~/lib/releaseNotes'

/** Highlights of two versions, in both app locales: a sample picks the active one. */
export const FIXTURE_RELEASES: Record<'de' | 'en', VersionNotes[]> = {
  de: [
    { version: '0.27.0', bullets: [
      { title: 'Ruhigere Leiste.', text: 'Der Schriftzug steht jetzt frei links neben der Navigation.' },
      { title: 'Neue Aufgabe auf der Karte.', text: 'Du tippst den Titel und die Karte füllt sich Schritt für Schritt.' },
    ] },
    { version: '0.26.0', bullets: [
      { title: 'Daten im Blick.', text: 'Die Einstellungen zeigen, wo deine Daten liegen und wann zuletzt gesichert wurde.' },
    ] },
  ],
  en: [
    { version: '0.27.0', bullets: [
      { title: 'Calmer bar.', text: 'The wordmark now stands on its own left of the navigation.' },
      { title: 'Add a task on the card.', text: 'You type the title and the card fills in step by step.' },
    ] },
    { version: '0.26.0', bullets: [
      { title: 'Your data at a glance.', text: 'Settings show where your data lives and when it was last backed up.' },
    ] },
  ],
}

const resolved = <T>(value: T) => async (..._args: unknown[]): Promise<T> => value

/** Builds the fixture's `WhatsNew` (exported for its tests; samples use `provideWhatsNewFixture`). */
export function createWhatsNewFixture(entries: VersionNotes[]): WhatsNew {
  return {
    available: true,
    state: reactive({ open: true, entries, autoStarted: true }),
    checkAfterUpdate: resolved(undefined),
    openReopen: resolved(undefined),
    close: () => {},
  }
}

/** Provides a What's new fixture to the sample below the calling setup (a catalog fixture's body). */
export function provideWhatsNewFixture(entries: VersionNotes[]): WhatsNew {
  const whatsNew = createWhatsNewFixture(entries)
  provide(WHATS_NEW_OVERRIDE_KEY, whatsNew)
  return whatsNew
}
