import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). Open in a window crop (#1154)
 * from a data-folder fixture (#1162): its buttons never run there, and the fixture's `resolveConflict` does nothing either.
 */
export default {
  component: 'DataConflictModal',
  source: 'app',
  alternatives: ['DataRestoreModal', 'UModal'],
  screen: '/settings/data',
  stage: 'window',
  variants: [
    { id: 'both', label: 'unsaved changes: keep mine or load theirs', fixture: 'dataFolderConflict' },
    { id: 'reload', label: 'no unsaved changes: Neu laden', fixture: 'dataFolderConflictReload' },
    { id: 'lacks-mine', label: 'other file lacks my last save: keep mine or load theirs', fixture: 'dataFolderConflictLacksMine' },
  ],
  states: [],
} satisfies CatalogEntry
