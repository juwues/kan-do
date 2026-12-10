import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/feedback/FeedbackAnnotator.vue` (the manifest). The
 * fixture screenshot with a rectangle and a redaction from a feedback fixture (#1165): drawing another mark, undo, clear and the mask
 * toggle work on the sample's own marks and on nothing else. `feedback.spec.ts` exercises it inside the dialog.
 */
export default {
  component: 'FeedbackAnnotator',
  source: 'app',
  alternatives: ['UButton'],
  screen: '/tasks',
  variants: [
    { id: 'marked', label: 'the screenshot with two marks', fixture: 'feedbackAnnotator' },
  ],
  states: [],
} satisfies CatalogEntry
