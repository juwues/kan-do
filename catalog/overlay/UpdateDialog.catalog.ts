import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). */
export default {
  component: 'UpdateDialog',
  source: 'app',
  alternatives: ['WhatsNewDialog', 'UModal'],
  screen: '/settings/updates',
  sampleNote: "reads the updater state of `useAppUpdater` (module-level): a sample would change the running app's update state, so it is not on an overlay stage yet; #1163 brings it with a fixture seam.",
  states: [],
} satisfies CatalogEntry
