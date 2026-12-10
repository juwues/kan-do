import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). Docked right in a window crop (#1154); the drawer at 390 px. */
export default {
  component: 'TaskSheet',
  source: 'app',
  alternatives: ['ResponsiveOverlay'],
  screen: '/tasks',
  stage: 'window',
  variants: [{ id: 'add', label: 'add route: side sheet (the detail route\'s morph sheet grows from a card and is not staged)', props: { title: { $t: 'menu.newTask' } }, slots: { default: { $t: 'task.detail.notesEmpty' } } }],
  states: [],
} satisfies CatalogEntry
