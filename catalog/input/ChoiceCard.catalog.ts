import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of `components/ui/ChoiceCard.vue` (the manifest). */

export default {
  component: 'ChoiceCard',
  source: 'app',
  alternatives: ['ChoiceChip', 'URadioGroup', 'ListRow'],
  variants: [
    { id: 'go-on', label: 'answer that opens something (arrow)', props: { icon: 'i-lucide-monitor' }, slot: { $t: 'onboarding.page.samples' } },
    { id: 'checkbox', label: 'one of several apps, ticked on its own (square check)', props: { icon: 'i-kdsource-notion', modelValue: false }, slot: { $t: 'onboarding.flow.local.notion' } },
  ],
  states: [
    { id: 'selected', state: 'selected', props: { icon: 'i-kdsource-notion', modelValue: true }, slot: { $t: 'onboarding.flow.local.notion' } },
    { id: 'checkbox-disabled', state: 'disabled', label: 'checkbox card, disabled', props: { icon: 'i-kdsource-todoist', modelValue: false, disabled: true }, slot: { $t: 'onboarding.flow.local.todoist' } },
    { id: 'disabled', state: 'disabled', props: { icon: 'i-lucide-monitor', disabled: true }, slot: { $t: 'onboarding.page.samples' } },
    { id: 'focus', state: 'focus', props: { icon: 'i-lucide-monitor' }, slot: { $t: 'onboarding.page.samples' } },
  ],
  content: [
    { id: 'long-text', case: 'long-text', label: 'long German text', props: { icon: 'i-lucide-monitor' }, slot: { $t: 'board.dropToComplete' } },
  ],
} satisfies CatalogEntry
