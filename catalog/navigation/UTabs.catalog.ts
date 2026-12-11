import type { CatalogEntry } from '../types'

const items = [
  { label: { $t: 'settings.tabs.board' }, value: 'board' },
  { label: { $t: 'settings.tabs.sources' }, value: 'sources' },
  { label: { $t: 'settings.tabs.manage' }, value: 'manage' },
]

/** Nuxt UI tabs (#73). The one tab implementation; `design-patterns.test.ts` rejects a hand-rolled `role="tab"`. */
export default {
  component: 'UTabs',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'navigation',
  description: 'A row of tabs that switches between a few views of one place.',
  usage: [
    '- `<UTabs v-model="tab" :items="items" :content="false" />`',
    '- Switching between a few views of the same page (settings groups, the statistics tiles, the phone recap decks)',
    '- `:content="false"` with the page rendering the view, or the item slots where the view is the panel of its tab (Details, Notiz and Eigenschaften of the task sheet; `/settings/topics`)',
    '- `pill` is the white chip on a grey track; `link` in `xl` (16 px labels, 44 px, a 2 px underline) is the navigation of a page (Einstellungen)',
    '- A switcher that must reach 44 px at 390 sets `touch-target` through `:ui` (placement only)',
    '- Keyboard: arrow keys move, Home/End jump',
  ].join('\n'),
  avoid: [
    '- Not for moving between places of the app (AppNav, whose selected rules are DESIGN.md "Components")',
    '- Not a step indicator (SetupRail)',
    '- Not a page indicator (BoardPageDots)',
    '- Not a toggle for one setting (USwitch)',
  ].join('\n'),
  alternatives: ['AppNav', 'SetupRail', 'BoardPageDots'],
  theme: 'tabs',
  matrix: { axes: ['variant', 'size'], props: { items, content: false, defaultValue: 'board' } },
  states: [
    { id: 'disabled', state: 'disabled', props: { items: [{ label: { $t: 'settings.tabs.board' }, value: 'board' }, { label: { $t: 'settings.tabs.sources' }, value: 'sources', disabled: true }], content: false, defaultValue: 'board', variant: 'pill' } },
  ],
  content: [
    { id: 'long-text', case: 'long-text', props: { items: [{ label: { $t: 'recap.deck.undone' }, value: 'a' }, { label: { $t: 'board.dropToComplete' }, value: 'b' }], content: false, defaultValue: 'a', variant: 'pill', class: 'max-w-72' } },
  ],
} satisfies CatalogEntry
