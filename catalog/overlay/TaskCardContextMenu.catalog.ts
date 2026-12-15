import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). Each example opens the real menu
 * in the board sample host (its actions read the sample's own stores; no item runs on a stage, #1154 D3) over a skeleton
 * card, by the same synthetic right-click its keyboard path dispatches (the full list; the reduced tap menu has no sample).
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
  ],
  states: [],
} satisfies CatalogEntry
