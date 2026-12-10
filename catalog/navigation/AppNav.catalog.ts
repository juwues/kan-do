import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/nav/AppNav.vue` (the manifest). The real bar in a frame of its
 * own over a skeleton page (#1165, `AppNavOnPage`), in the board host: a fixture route (`useLiveRoute`'s seam, since `/ui` has no bar
 * and selects no place), a closed day-close and feedback state and, per example, the recap open or a failing source in the sample's
 * own stores. Every link and button does nothing (`inertActions`). The form follows the window: the phone form shows at a 390 px
 * window (an accepted trade-off, like the stages'). `app-nav.spec.ts` covers selected state, `aria-current` and the more panel.
 */
export default {
  component: 'AppNav',
  source: 'app',
  alternatives: ['MorePanel', 'UTabs'],
  screen: '/tasks',
  host: 'board',
  hostWide: true,
  inertActions: true,
  sample: 'AppNavOnPage',
  variants: [
    { id: 'board', label: 'on the board: its place selected, the view trigger beside the bar', fixture: 'appNavBoard' },
    { id: 'statistics', label: 'on Statistics: selected', fixture: 'appNavStatistics' },
    { id: 'third-segment', label: 'on Settings: the page behind ⋯ as the third segment', fixture: 'appNavSettings' },
    { id: 'problem', label: 'a source that cannot sync: the status dot on ⋯', fixture: 'appNavProblem' },
    { id: 'recap', label: 'new-day recap open: Look back and Statistics', fixture: 'appNavRecap' },
  ],
  states: [],
} satisfies CatalogEntry
