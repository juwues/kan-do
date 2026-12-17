import type { CatalogEntry } from '../types'
import { ICONS } from '../../lib/icons.ts'

/** Description, usage and avoid come from the doc block of `components/ui/EmptyState.vue` (the manifest). */
export default {
  component: 'EmptyState',
  source: 'app',
  alternatives: ['EmptyNote', 'UAlert'],
  variants: [
    { id: 'default', props: { icon: ICONS.delete, subline: { $t: 'trash.emptyHint' } }, slot: { $t: 'trash.empty' } },
    { id: 'no-subline', props: { icon: 'i-lucide-tag' }, slot: { $t: 'settings.topics.emptyTopics' } },
  ],
  states: [],
  content: [
    { id: 'empty', case: 'empty', props: { icon: 'i-lucide-tag', subline: { $t: 'settings.topics.emptyTopicsHint' } }, slot: { $t: 'settings.topics.emptyTopics' } },
  ],
} satisfies CatalogEntry
