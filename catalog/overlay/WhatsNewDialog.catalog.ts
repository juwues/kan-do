import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). */
export default {
  component: 'WhatsNewDialog',
  source: 'app',
  alternatives: ['UpdateDialog', 'UModal'],
  screen: '/settings/updates',
  sampleNote: "reads the release highlights and the seen version of `useWhatsNew` (module-level): a sample would change the running app's state, so it is not on an overlay stage yet; #1163 brings it with a fixture seam.",
  states: [],
} satisfies CatalogEntry
