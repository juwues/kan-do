import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). In a window crop in the board
 * sample host (#1164): a recap fixture (`newDayRecapFixture.ts`) opens it on the demo board's day before, in place on the
 * stage; the app's recap state, its marker and the board stay untouched, and its buttons never run.
 */
export default {
  component: 'NewDayRecap',
  source: 'app',
  alternatives: ['DayCloseStage', 'ResponsiveOverlay'],
  screen: '/tasks',
  host: 'board',
  stage: 'window',
  opens: 'mount',
  variants: [
    { id: 'both', label: 'done and still open: both decks (one at a time on a phone)', fixture: 'newDayRecap' },
    { id: 'all-done', label: 'nothing left open: the done deck alone', fixture: 'newDayRecapAllDone' },
  ],
  states: [],
} satisfies CatalogEntry
