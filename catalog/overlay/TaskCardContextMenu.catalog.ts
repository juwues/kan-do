import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). Each example opens the real menu
 * in the board sample host (its actions read the sample's own stores; no item runs on a stage, #1154 D3) over a skeleton
 * card, by the same synthetic right-click its keyboard path dispatches (the full list). The `tap` example's ground (`card-tap`) hands
 * that event to the card's own tap opener instead, so it shows the reduced list a phone tap opens (#1267, #1303).
 */
export default {
  component: 'TaskCardContextMenu',
  source: 'app',
  alternatives: ['UContextMenu', 'UDropdownMenu'],
  screen: '/tasks',
  host: 'board',
  stage: 'menu',
  opens: 'contextmenu',
  variants: [
    { id: 'open', label: 'open task, right-click', ground: 'card', fixture: 'firstOpenTaskObject' },
    { id: 'done', label: 'done task', ground: 'card', fixture: 'firstDoneTaskObject' },
    { id: 'tap', label: 'open task, tap on the phone', ground: 'card-tap', fixture: 'firstOpenTaskObject' },
  ],
  states: [],
} satisfies CatalogEntry
