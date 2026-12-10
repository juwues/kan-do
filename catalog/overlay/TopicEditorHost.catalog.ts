import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). In a window crop (#1154) in the
 * board sample host (the demo board's topics): the inline panel from 768 px, the bottom drawer at the 390 px choice.
 */
export default {
  component: 'TopicEditorHost',
  source: 'app',
  alternatives: ['UDrawer'],
  screen: '/settings/topics',
  host: 'board',
  stage: 'window',
  opens: 'mount',
  variants: [{ id: 'topic', label: 'edit a topic of the board', props: { topic: 'Angebote' } }],
  states: [],
} satisfies CatalogEntry
