import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). Open in a window crop (#1154) from a
 * feedback fixture (#1165, `useFeedback`'s seam): a fixed draft, the fixture screenshot and a chosen send route. The app's draft,
 * its token check, its capture and its relay stay untouched; "Feedback senden" and the other buttons only close the example, which reopens.
 * `feedback.spec.ts`, `feedback-screenshot.spec.ts` and `feedback-mask.spec.ts` cover the real flow and the masking of `data-private` text.
 */
export default {
  component: 'FeedbackDialog',
  source: 'app',
  alternatives: ['UModal'],
  screen: '/tasks',
  stage: 'window',
  variants: [
    { id: 'form', label: 'form: title, description, picked element and screenshot (relay route)', fixture: 'feedbackForm' },
    { id: 'form-empty', label: 'form: empty draft, next step disabled', fixture: 'feedbackFormEmpty' },
    { id: 'annotate', label: 'annotate step: marks on the captured screenshot', fixture: 'feedbackAnnotate' },
    { id: 'review-relay', label: 'review, relay route: retention notice, consent box unticked, send disabled', fixture: 'feedbackReviewRelay', scrollEnd: true },
    { id: 'review-owner', label: 'review, owner token: send as an issue, the image goes into the repository', fixture: 'feedbackReviewOwner' },
    { id: 'review-browser', label: 'review, no relay: open on GitHub with a prefilled link', fixture: 'feedbackReviewBrowser' },
    { id: 'send-problem', label: 'error: the relay send failed, the draft survives', fixture: 'feedbackSendProblem', scrollEnd: true },
  ],
  states: [],
} satisfies CatalogEntry
