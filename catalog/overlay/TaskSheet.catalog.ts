import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). Docked right in a window crop (#1154); the drawer at 390 px. */
export default {
  component: 'TaskSheet',
  source: 'app',
  alternatives: ['ResponsiveOverlay'],
  screen: '/tasks',
  stage: 'window',
  variants: [{ id: 'add', label: 'add-task sheet with a title', props: { title: 'Neue Aufgabe' }, slots: { default: 'Inhalt des Blatts' } }],
  states: [],
} satisfies CatalogEntry
