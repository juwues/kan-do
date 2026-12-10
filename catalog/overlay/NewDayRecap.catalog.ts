import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). */
export default {
  component: 'NewDayRecap',
  source: 'app',
  alternatives: ['DayCloseStage', 'ResponsiveOverlay'],
  screen: '/tasks',
  sampleNote: "is the recap stage on the welcome photo under the app bar on the first start of a new day; it reads the board and the recap snapshot of `useNewDayRecap` (module-level), so a sample would change the running app's recap state; #1164 brings it on an overlay stage with a fixture seam.",
  states: [],
} satisfies CatalogEntry
