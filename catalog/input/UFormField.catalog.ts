import type { CatalogEntry } from '../types'

/**
 * Nuxt UI field wrapper: label, hint, help and error around one control. The theme sets the one error colour
 * (`error-700`, AA on the page ground); call sites only place it (`:ui` for `root` and an `sr-only` label).
 */
export default {
  component: 'UFormField',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'input',
  description: 'The one field wrapper: a label, help text and an error for one control.',
  usage: [
    '- `<UFormField name="title" :label="t(\'…\')" :error="error"><UInput v-model="title" /></UFormField>`',
    '- Around every labelled control (UInput, USelect, UTextarea, UCheckbox, USwitch)',
    '- `label` names it, `help` explains it, `error` shows the failure below the control at one placement (the control gets `color="error"` and `highlight`)',
    '- A visually hidden label is `:ui="{ label: \'sr-only\' }"`, never a missing one',
  ].join('\n'),
  avoid: [
    '- Not around a control that has no label of its own (a title field in a card keeps its own error line)',
    '- Not around a button',
    '- Not as a layout grid: spacing between fields belongs to the parent',
    '- Not for a property row of the task sheet (`TaskPropertyRow`)',
  ].join('\n'),
  alternatives: ['TaskPropertyRow'],
  theme: 'form-field',
  matrix: {
    axes: ['size'],
    props: { label: { $t: 'task.field.notes' }, help: { $t: 'task.form.durationHint' } },
  },
  states: [
    { id: 'error', state: 'error', props: { label: { $t: 'task.field.title' }, error: { $t: 'task.form.titleRequired' } } },
    { id: 'required', state: 'focus', label: 'required with help', props: { label: { $t: 'task.field.title' }, required: true, help: { $t: 'task.form.durationHint' } } },
  ],
  content: [
    { id: 'long-text', case: 'long-text', label: 'long German help', props: { label: { $t: 'task.field.notes' }, help: { $t: 'board.dropToComplete' } } },
  ],
} satisfies CatalogEntry
