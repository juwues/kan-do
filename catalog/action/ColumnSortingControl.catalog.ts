import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of `components/board/ColumnSortingControl.vue` (the manifest). */
export default {
  component: 'ColumnSortingControl',
  source: 'app',
  alternatives: [],
  variants: [
    { id: 'open-column', label: 'Offen, its default (manual)', props: { status: 0, sorting: null } },
    { id: 'done-column', label: 'Erledigt, completed last: the dot', props: { status: 3, sorting: { field: 'dateCompleted', direction: 'desc' } } },
  ],
  states: [
    { id: 'focus', state: 'focus', props: { status: 0, sorting: null } },
  ],
  content: [
    { id: 'long-text', case: 'long-text', label: 'sorted by priority: the dot, field and hint in the name', props: { status: 0, sorting: { field: 'priority', direction: 'desc' } } },
  ],
} satisfies CatalogEntry
