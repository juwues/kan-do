import type { CatalogEntry } from '../types'

export default {
  component: 'UCard',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'display',
  description: 'A surface with optional header, body and footer; the app uses it for the board card only.',
  usage: [
    '- `<UCard variant="task">…the card\'s content…</UCard>`',
    '- Only `variant="task"` for the board card (TaskCard)',
    '- Grouped surfaces other than the board card use the plain hairline layout of the page, not a card',
  ].join('\n'),
  avoid: [
    '- Not a list row (ListRow)',
    '- Not a modal surface (UModal)',
    '- Do not nest cards',
    '- Not a task (`TaskCard` is the board card)',
  ].join('\n'),
  alternatives: ['TaskCard', 'ListRow'],
  theme: 'card',
  matrix: { axes: ['variant'], slot: { $t: 'board.dropToComplete' } },
  states: [],
} satisfies CatalogEntry
