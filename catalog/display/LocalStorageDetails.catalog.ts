import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). Renders from a data-folder
 * fixture (#1162). "Lösen" would open the app's one conflict modal, so its buttons do nothing here (`inertActions`).
 */
export default {
  component: 'LocalStorageDetails',
  source: 'app',
  alternatives: ['DataStorageNotice'],
  screen: '/settings?tab=sources',
  inertActions: true,
  variants: [
    { id: 'folder', label: 'plain folder', fixture: 'dataFolderLocal' },
    { id: 'icloud', label: 'iCloud folder (cloud line)', fixture: 'dataFolderCloud' },
  ],
  states: [{ id: 'error', state: 'error', label: 'folder unavailable (the storage notice it starts with, then its own sentence)', fixture: 'dataFolderUnavailable' }],
} satisfies CatalogEntry
