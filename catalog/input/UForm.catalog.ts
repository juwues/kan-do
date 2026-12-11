import type { CatalogEntry } from '../types'

/** No samples: a form element has no chrome of its own; its look is the fields inside it. */
export default {
  component: 'UForm',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'input',
  description: 'A form that validates its fields together and focuses the first error on submit.',
  usage: [
    '- `<UForm :state="state" :schema="schema" @submit="save"><UFormField name="title" … /></UForm>`',
    '- Around a form whose fields validate together (TaskForm)',
    '- Fields inside are `UFormField`s with a `name`; submit goes through `@submit`',
  ].join('\n'),
  avoid: [
    '- Not for one control that saves on change (InlineEditable, USwitch)',
    '- Not as layout: a plain `<form>` is enough when nothing validates',
  ].join('\n'),
  alternatives: [],
  theme: 'form',
  sampleNote: 'a form element has no chrome of its own; its look is the UFormFields inside it (see UFormField) and TaskForm shows it (task-form-structure.spec.ts).',
  states: [],
} satisfies CatalogEntry
