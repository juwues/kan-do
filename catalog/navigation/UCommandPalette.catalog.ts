import type { CatalogEntry } from '../types'

/**
 * Nuxt UI command palette (#73): used once, inside the `CommandPalette` modal. On its stage (#1154) it renders inline in a
 * panel (it is no overlay itself); the groups are entry data, no command runs (#1154 D3). The real palette is exercised by
 * `command-palette.spec.ts` (empty and loading included).
 */
export default {
  component: 'UCommandPalette',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'navigation',
  description: 'A searchable list of grouped commands with keyboard navigation: the body of the Cmd/Ctrl+K palette.',
  usage: [
    '- `<UCommandPalette :groups="groups" :back="false" :placeholder="t(\'…\')" />`',
    '- `groups` of items with an icon, a label and `kbds`',
    '- `loading` while the tasks load, an `#empty` slot with EmptyNote, `:back="false"`',
    '- `:ui` only places (padding, height)',
  ].join('\n'),
  avoid: [
    '- Not for navigation by pointer (AppNav, MorePanel)',
    '- Not a select (USelectMenu)',
    '- The palette is desktop and keyboard only',
    '- Not for the app\'s own palette (`CommandPalette`, which builds on this one)',
  ].join('\n'),
  alternatives: ['CommandPalette'],
  theme: 'command-palette',
  stage: 'menu',
  opens: 'mount',
  variants: [
    {
      id: 'commands',
      label: 'grouped commands, no query yet',
      props: {
        autofocus: false,
        back: false,
        placeholder: { $t: 'commandPalette.placeholder' },
        groups: [
          { id: 'actions', label: { $t: 'commandPalette.groupActions' }, items: [{ label: { $t: 'commandPalette.addTask' }, icon: 'i-lucide-plus', kbds: ['n'] }, { label: { $t: 'commandPalette.dayClose' }, icon: 'i-lucide-sunrise' }] },
          { id: 'places', label: { $t: 'commandPalette.groupPlaces' }, items: [{ label: { $t: 'commandPalette.openStatistics' }, icon: 'i-lucide-chart-column' }, { label: { $t: 'commandPalette.openSettings' }, icon: 'i-lucide-settings' }] },
        ],
      },
    },
  ],
  states: [],
  content: [
    {
      id: 'empty',
      case: 'empty',
      label: 'a query that matches nothing',
      props: {
        autofocus: false,
        back: false,
        searchTerm: 'Kalender',
        groups: [{ id: 'actions', label: { $t: 'commandPalette.groupActions' }, items: [{ label: { $t: 'commandPalette.addTask' }, icon: 'i-lucide-plus' }] }],
      },
    },
  ],
} satisfies CatalogEntry
