import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). The items are built by the fixtures `columnItem*` from the
 * sample board's demo tasks, the way BoardColumn builds them; static, so no context menu. A stack's `expand` and `close` events are not handled here: a
 * click changes nothing, and the sample host keeps its own stack state.
 */
export default {
  component: 'BoardColumnItem',
  source: 'app',
  alternatives: ['SortableTaskWrapper', 'TaskStack', 'TaskCard'],
  host: 'board',
  screen: '/tasks',
  variants: [
    { id: 'card', label: 'card', fixture: 'columnItemCard', props: { taskStatus: 0, staticMode: true } },
    { id: 'stack', label: 'collapsed stack', fixture: 'columnItemStack', props: { taskStatus: 0, staticMode: true } },
    { id: 'stack-header', label: 'expanded stack: header row', fixture: 'columnItemStackHeader', props: { taskStatus: 0, staticMode: true } },
    { id: 'gap', label: 'deleted card: gap', fixture: 'columnItemGap', props: { taskStatus: 0, staticMode: true } },
  ],
  states: [],
} satisfies CatalogEntry
