import type { CatalogEntry } from '../types'

/** Nuxt UI checkbox: a ticked box is the primary fill by theme default (DESIGN.md "States", #606); no call site sets a colour. */
export default {
  component: 'UCheckbox',
  source: 'nuxt-ui',
  kind: 'primitive',
  category: 'input',
  description: 'A checkbox for an independent yes/no among several, or a consent.',
  usage: [
    '- `<UCheckbox v-model="agreed" :label="t(\'…\')" />`',
    '- An independent yes/no among several, or a consent, in the theme colour (green when ticked)',
    '- Never set a `color` at the call site',
    '- Always give it a `label` (or an `aria-label`)',
  ].join('\n'),
  avoid: [
    '- Not for a setting that applies at once (USwitch)',
    '- Not for one of several exclusive options (URadioGroup)',
    '- Not for a toggle button (UButton with `aria-pressed`)',
  ].join('\n'),
  alternatives: ['USwitch', 'URadioGroup'],
  theme: 'checkbox',
  matrix: {
    axes: ['color', 'size'],
    props: { label: { $t: 'board.sync.stackCards' } },
  },
  states: [
    { id: 'selected', state: 'selected', props: { modelValue: true, label: { $t: 'board.sync.stackCards' } } },
    { id: 'disabled', state: 'disabled', props: { disabled: true, label: { $t: 'board.sync.stackCards' } } },
    { id: 'focus', state: 'focus', props: { label: { $t: 'board.sync.stackCards' } } },
  ],
  content: [
    { id: 'long-text', case: 'long-text', label: 'long German label', props: { label: { $t: 'board.dropToComplete' } } },
  ],
} satisfies CatalogEntry
