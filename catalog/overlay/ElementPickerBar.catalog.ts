import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). In a window crop over a skeleton page
 * (#1154) from a stand-in (#1165, `ElementPickerBarOnPage`): the real bar over a picker fixture (`useElementPicker`'s seam) with
 * the first skeleton card as the candidate. The app's picker stays idle: no listener on the page, no pick.
 */
export default {
  component: 'ElementPickerBar',
  source: 'app',
  alternatives: ['UTooltip', 'FeedbackDialog'],
  screen: '/tasks',
  stage: 'window',
  opens: 'mount',
  sample: 'ElementPickerBarOnPage',
  variants: [
    { id: 'candidate', label: 'a card under the pointer: outline, name chip and hint bar', props: { candidate: true } },
    { id: 'no-candidate', label: 'nothing found yet: the hint bar alone', props: { candidate: false } },
  ],
  states: [],
} satisfies CatalogEntry
