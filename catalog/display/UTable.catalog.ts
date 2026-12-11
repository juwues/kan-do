import type { CatalogEntry } from '../types'

export default {
  component: 'UTable',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'display',
  description: 'A data table for records with several comparable columns.',
  usage: [
    '- `<UTable :data="rows" :columns="columns" />`',
    '- Tabular records with several comparable columns (the completed-tasks table of the Statistik page, TasksTable)',
    '- Pass `data` and `columns`',
  ].join('\n'),
  avoid: [
    '- Not for a list of one-line rows with actions (ListRow)',
    '- Not for layout',
  ].join('\n'),
  alternatives: ['ListRow'],
  theme: 'table',
  variants: [
    { id: 'default', props: { data: [{ title: 'Angebot Müller schreiben', time: '60 min' }, { title: 'Rechnung prüfen', time: '30 min' }], columns: [{ accessorKey: 'title', header: 'Aufgabe' }, { accessorKey: 'time', header: 'Zeit' }] } },
  ],
  states: [
    { id: 'loading', state: 'loading', props: { data: [], loading: true, columns: [{ accessorKey: 'title', header: 'Aufgabe' }] } },
  ],
  content: [
    { id: 'empty', case: 'empty', props: { data: [], columns: [{ accessorKey: 'title', header: 'Aufgabe' }] } },
  ],
} satisfies CatalogEntry
