import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/settings/DataStorageNotice.vue` (the manifest).
 * Renders from a data-folder fixture (#1162); a fixture conflict never opens the app's conflict modal by itself
 * (`useConflictAutoOpen` skips below a fixture), and "Lösen" would, so the actions do nothing here (`inertActions`).
 */
export default {
  component: 'DataStorageNotice',
  source: 'app',
  alternatives: ['UAlert'],
  screen: '/settings/data',
  inertActions: true,
  variants: [
    { id: 'conflict', label: 'conflict (warning)', fixture: 'dataFolderConflict' },
    { id: 'copies', label: 'conflict copies (warning)', fixture: 'dataFolderCopies' },
    { id: 'cloud', label: 'iCloud upload late (neutral, Ausblenden)', fixture: 'dataFolderCloudPending' },
  ],
  states: [{ id: 'error', state: 'error', label: 'folder unavailable (error)', fixture: 'dataFolderUnavailable' }],
} satisfies CatalogEntry
