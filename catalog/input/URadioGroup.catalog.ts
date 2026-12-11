import type { CatalogEntry } from '../types'

/**
 * Nuxt UI radio group (reka-ui RadioGroup underneath): the one radio implementation for labelled options. Pictures as
 * options are SwatchRadioGroup; the onboarding cards keep reka-ui's RadioGroup directly (LocalSetupFlow).
 */
export default {
  component: 'URadioGroup',
  source: 'nuxt-ui',
  kind: 'primitive',
  category: 'input',
  description: 'A group of exclusive, labelled options that are all visible at once.',
  usage: [
    '- `<URadioGroup v-model="choice" :items="items" :legend="t(\'…\')" color="neutral" variant="list" />`',
    '- Two to five exclusive, labelled options that are all worth seeing at once: `color="neutral"`, the `list` variant',
    '- Give the group a `legend` or `aria-label`',
  ].join('\n'),
  avoid: [
    '- Not for options that are pictures (SwatchRadioGroup)',
    '- Not for a long list (USelect, USelectMenu)',
    '- Not for independent yes/no choices (UCheckbox, USwitch)',
  ].join('\n'),
  alternatives: ['SwatchRadioGroup', 'USelect', 'UCheckbox'],
  theme: 'radio-group',
  matrix: {
    axes: ['variant', 'orientation'],
    props: {
      color: 'neutral',
      modelValue: 'a',
      items: [
        { label: { $t: 'topic.hue.red' }, value: 'a' },
        { label: { $t: 'topic.hue.green' }, value: 'b' },
      ],
    },
  },
  states: [
    { id: 'disabled', state: 'disabled', props: { disabled: true, color: 'neutral', modelValue: 'a', items: [{ label: { $t: 'topic.hue.red' }, value: 'a' }, { label: { $t: 'topic.hue.green' }, value: 'b' }] } },
  ],
  content: [
    { id: 'long-text', case: 'long-text', label: 'long German label', props: { color: 'neutral', modelValue: 'a', items: [{ label: { $t: 'board.dropToComplete' }, value: 'a' }, { label: { $t: 'topic.hue.green' }, value: 'b' }] } },
  ],
} satisfies CatalogEntry
