import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). Open in a window crop (#1154)
 * with the folder the picker would have returned (#1162): its buttons never run there, and the fixture's `applyFolder`
 * does nothing either.
 */
export default {
  component: 'DataFolderChangeModal',
  source: 'app',
  alternatives: ['DataRestoreModal', 'UModal'],
  screen: '/settings/data',
  stage: 'window',
  variants: [
    { id: 'empty', label: 'empty folder: copy my data', fixture: 'dataFolderChangeEmpty' },
    { id: 'has-data', label: 'folder with data: use or replace', fixture: 'dataFolderChangeHasData' },
  ],
  states: [],
} satisfies CatalogEntry
