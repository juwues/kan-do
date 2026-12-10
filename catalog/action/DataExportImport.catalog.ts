import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/settings/DataExportImport.vue` (the manifest).
 * Rendered in the board host (#1162): the web form reads the sample's own board store (a connected source adds the token
 * sentence); the data folder is a fixture, so a desktop dev window reads no real one either. Its export and import would
 * read the real storage and open a file dialog, so the buttons do nothing here (`inertActions`).
 */
export default {
  component: 'DataExportImport',
  source: 'app',
  alternatives: ['UButton'],
  screen: '/settings/data',
  host: 'board',
  inertActions: true,
  variants: [
    { id: 'local', label: 'Local source only', fixture: 'dataTransferLocal' },
    { id: 'source', label: 'a source connected (token sentence)', fixture: 'dataTransferSource' },
  ],
  states: [],
} satisfies CatalogEntry
