import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of `components/ui/EmptyState.vue` (the manifest). */
export default {
  component: 'EmptyState',
  source: 'app',
  alternatives: ['EmptyNote', 'UAlert'],
  variants: [
    { id: 'default', props: { icon: 'i-ph-trash-light', subline: { $t: 'trash.emptyHint' } }, slot: { $t: 'trash.empty' } },
    { id: 'no-subline', props: { icon: 'i-ph-tag-light' }, slot: { $t: 'settings.topics.emptyTopics' } },
    { id: 'slot', label: 'slot: the dashed row where the first item of a list lands', props: { variant: 'slot', label: { $t: 'task.subtasks.add' } }, slot: { $t: 'task.subtasks.slot' } },
  ],
  states: [],
  content: [
    { id: 'empty', case: 'empty', props: { icon: 'i-ph-tag-light', subline: { $t: 'settings.topics.emptyTopicsHint' } }, slot: { $t: 'settings.topics.emptyTopics' } },
    { id: 'slot-long-text', case: 'long-text', props: { variant: 'slot', label: { $t: 'task.subtasks.add' } }, slot: { $t: 'task.subtasks.allDone' } },
  ],
} satisfies CatalogEntry
