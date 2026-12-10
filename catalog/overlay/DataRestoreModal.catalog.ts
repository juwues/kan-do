import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). Open in a window crop (#1154); its confirm never runs there, and the fixture's `run` replaces nothing either. */
export default {
  component: 'DataRestoreModal',
  source: 'app',
  alternatives: ['DataConflictModal', 'UModal'],
  screen: '/settings/data',
  stage: 'window',
  variants: [{ id: 'backup', label: 'restore a backup', fixture: 'restoreRequest' }],
  states: [],
} satisfies CatalogEntry
