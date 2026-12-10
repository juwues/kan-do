import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). */
export default {
  component: 'DataConflictModal',
  source: 'app',
  alternatives: ['DataRestoreModal', 'UModal'],
  screen: '/settings/data',
  sampleNote: "reads the desktop data file state of `useDataFolder` (module-level): a sample would change the running app's conflict state, so it is not on an overlay stage yet; #1162 brings it with a fixture seam.",
  states: [],
} satisfies CatalogEntry
