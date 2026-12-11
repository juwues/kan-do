import type { CatalogEntry } from '../types'

/**
 * Nuxt UI text input. The matrix is the merged theme's variant x size; the app uses the theme default `lg` (36 px, the
 * `--field-h` token; kd#178) everywhere and `xl` only for the title fields.
 */
export default {
  component: 'UInput',
  source: 'nuxt-ui',
  kind: 'primitive',
  category: 'input',
  description: 'The one single-line text field, for every typed single-line value.',
  usage: [
    '- `<UInput v-model="title" :placeholder="t(\'…\')" />`',
    '- A labelled field sits in a `UFormField` (label, help, error)',
    '- A field in a row of the task sheet or a card uses the `ghost` variant and its own label',
    '- Set no `size`: the theme default (36 px, 44 px on a phone) is the one field height; only a title field sets `xl`',
    '- A field that loads also sets `disabled`',
    '- An error sets `color="error"` and `highlight` and shows its text through the `UFormField` `error`',
  ].join('\n'),
  avoid: [
    '- Not for several lines (UTextarea)',
    '- Not for a choice from a list (USelect, USelectMenu)',
    '- Not for editing a displayed value in place (InlineEditable)',
  ].join('\n'),
  alternatives: ['UTextarea', 'USelect', 'InlineEditable'],
  theme: 'input',
  matrix: {
    axes: ['variant', 'size'],
    props: { placeholder: { $t: 'task.form.titlePlaceholder' } },
  },
  states: [
    { id: 'disabled', state: 'disabled', props: { disabled: true, placeholder: { $t: 'task.form.titlePlaceholder' } } },
    { id: 'loading', state: 'loading', props: { loading: true, placeholder: { $t: 'task.form.titlePlaceholder' } } },
    { id: 'error', state: 'error', props: { color: 'error', highlight: true, modelValue: '' , placeholder: { $t: 'task.form.titlePlaceholder' } } },
    { id: 'focus', state: 'focus', props: { placeholder: { $t: 'task.form.titlePlaceholder' } } },
  ],
  content: [
    { id: 'long-text', case: 'long-text', label: 'long German value', props: { modelValue: { $t: 'board.dropToComplete' } } },
  ],
} satisfies CatalogEntry
