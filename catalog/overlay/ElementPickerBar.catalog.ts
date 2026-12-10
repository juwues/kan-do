import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). */
export default {
  component: 'ElementPickerBar',
  source: 'app',
  alternatives: ['UTooltip', 'FeedbackDialog'],
  screen: '/tasks',
  sampleNote: "is the chrome of the feedback element picker and follows the pointer over the live page through `useElementPicker` (module-level): a sample would start the running app's picker, so it is not on an overlay stage yet; #1165 brings it with a fixture seam.",
  states: [],
} satisfies CatalogEntry
