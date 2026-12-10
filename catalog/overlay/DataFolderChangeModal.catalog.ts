import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). */
export default {
  component: 'DataFolderChangeModal',
  source: 'app',
  alternatives: ['DataRestoreModal', 'UModal'],
  screen: '/settings/data',
  sampleNote: "reads and drives the folder change of `useDataFolder` (module-level, the folder the native picker returned): a sample would change the running app's data folder state, so it is not on an overlay stage yet; #1162 brings it with a fixture seam.",
  states: [],
} satisfies CatalogEntry
