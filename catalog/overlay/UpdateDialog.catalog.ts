import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). Open in a window crop (#1154)
 * from an updater fixture (#1163, `useAppUpdater`'s seam): its buttons never run there, and the fixture's `install` does nothing either.
 */
export default {
  component: 'UpdateDialog',
  source: 'app',
  alternatives: ['WhatsNewDialog', 'UModal'],
  screen: '/settings/updates',
  stage: 'window',
  variants: [
    { id: 'available', label: 'update found, with Highlights', fixture: 'updateAvailable' },
    { id: 'no-notes', label: 'update found, no Highlights in the manifest', fixture: 'updateNoNotes' },
    { id: 'installing', label: 'installing: 42 %, cannot be closed', fixture: 'updateInstalling' },
    { id: 'install-failed', label: 'error: install failed, retry', fixture: 'updateInstallFailed' },
    { id: 'data-blocked', label: 'error: data folder unavailable (data_blocked)', fixture: 'updateDataBlocked' },
  ],
  states: [],
} satisfies CatalogEntry
