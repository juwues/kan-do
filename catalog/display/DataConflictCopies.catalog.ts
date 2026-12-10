import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). Renders from a data-folder
 * fixture (#1162); without copies it renders nothing. "Ablegen" runs the fixture's action, which does nothing.
 */
export default {
  component: 'DataConflictCopies',
  source: 'app',
  alternatives: ['ListRow'],
  screen: '/settings/data',
  variants: [{ id: 'two-copies', label: 'two copies (iCloud, Dropbox)', fixture: 'dataFolderCopies' }],
  states: [],
} satisfies CatalogEntry
