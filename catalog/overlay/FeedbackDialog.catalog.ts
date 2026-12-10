import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). */
export default {
  component: 'FeedbackDialog',
  source: 'app',
  alternatives: ['UModal'],
  screen: '/tasks',
  sampleNote: 'reads its steps, the screenshot and the relay consent from `useFeedback` (module-level): a sample would change the running app\'s feedback state, so it is not on an overlay stage yet; #1165 brings it with a fixture seam. The relay review step ends in the consent checkbox (#943, a UCheckbox beside a sentence): unticked it keeps "Feedback senden" disabled and named by aria-describedby; the owner and browser routes have none.',
  states: [],
} satisfies CatalogEntry
