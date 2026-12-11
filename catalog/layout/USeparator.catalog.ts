import type { CatalogEntry } from '../types'

export default {
  component: 'USeparator',
  source: 'nuxt-ui',
  kind: 'primitive',
  category: 'layout',
  description: 'A hairline between groups of content, optionally with a label or icon in the middle.',
  usage: [
    '- `<USeparator class="my-1" />`',
    '- Between the groups of a popover or menu panel (the app bar\'s MorePanel), with a `my-1` margin from the call site',
    '- The app sets no variant: the default `neutral` solid line',
    '- Place it with a class; do not restyle its colour',
  ].join('\n'),
  avoid: [
    '- Not a section heading (SectionHeader)',
    '- Not a card edge: grouped content on a page is spaced, not ruled',
    '- Do not stack one under every row of a list (ListRow carries its own hairline)',
  ].join('\n'),
  alternatives: ['SectionHeader'],
  theme: 'separator',
  matrix: { axes: ['color', 'size', 'type'], props: { class: 'w-24' } },
  variants: [
    { id: 'label', label: 'with a label', props: { label: { $t: 'nav.settings' }, class: 'w-48' } },
  ],
  states: [],
} satisfies CatalogEntry
