import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). */
export default {
  component: 'ListRow',
  source: 'app',
  alternatives: ['SourceRow', 'TasksTable'],
  variants: [
    { id: 'static', slot: { $t: 'sources.row.default' } },
    { id: 'action', props: { action: true }, slot: { $t: 'common.save' } },
    { id: 'link', props: { to: '/settings' }, slot: { $t: 'nav.settings' } },
  ],
  states: [
    { id: 'focus', state: 'focus', props: { action: true }, slot: { $t: 'common.save' } },
    { id: 'selected', state: 'selected', props: { action: true, expanded: true }, slot: { $t: 'common.save' } },
  ],
  content: [
    { id: 'long-text', case: 'long-text', props: { action: true }, slot: { $t: 'board.dropToComplete' } },
  ],
} satisfies CatalogEntry
