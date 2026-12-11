import type { CatalogEntry } from '../types'

export default {
  component: 'UBadge',
  source: 'nuxt-ui',
  kind: 'primitive',
  category: 'display',
  description: 'A small quiet label for a status or count next to text.',
  usage: [
    '- `<UBadge color="neutral" variant="soft" :label="t(\'…\')" />`',
    '- A quiet status or count next to text, such as the Standard marker on a source row: `neutral` `soft`, the default size',
    '- A domain chip with its own look (the stack pill) stays its own component',
  ].join('\n'),
  avoid: [
    '- Not a button or a link (UButton)',
    '- Not a notification (UAlert)',
    '- Not a task-status chip (the card footer chips are custom)',
    '- Not for the chips of a task card\'s footer (`TaskPriorityBadge`, `TaskStackPill`)',
  ].join('\n'),
  alternatives: ['TaskPriorityBadge', 'TaskStackPill'],
  theme: 'badge',
  matrix: { axes: ['color', 'variant', 'size'], only: { variant: ['soft'], size: ['md'] }, slot: { $t: 'sources.row.default' } },
  states: [],
  content: [
    { id: 'long-text', case: 'long-text', props: { color: 'neutral', variant: 'soft' }, slot: { $t: 'board.dropToComplete' } },
  ],
} satisfies CatalogEntry
