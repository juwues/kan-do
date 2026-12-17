import type { CatalogEntry } from '../types'

/**
 * Nuxt UI dropdown menu (#71). Each example opens on its stage (#1154) under a skeleton trigger; the items are entry
 * data. The real menus are covered by `sorting.spec.ts` and `task-detail.spec.ts`.
 */
export default {
  component: 'UDropdownMenu',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'action',
  description: 'A menu of actions or choices that opens from a button.',
  usage: [
    '- `<UDropdownMenu :items="items"><UButton color="neutral" variant="ghost" icon="i-lucide-ellipsis" square :aria-label="t(\'…\')" /></UDropdownMenu>`',
    '- Several secondary actions behind one trigger',
    '- The trigger is a ghost neutral `UButton`; icon-only ones set an `aria-label` (task sheet "more actions")',
    '- A menu that picks one of a few values shows the active one in the trigger (column sort)',
    '- Action items carry a leading `i-lucide-*` icon (a meaning that has an `ICONS` entry takes the glyph from there) and an i18n label; choice items (checkbox, radio) show their check instead of an icon',
    '- A destructive item sets `color: \'error\'`',
    '- `:ui` only places (width, wrapping), identity lives in the theme',
  ].join('\n'),
  avoid: [
    '- Not for navigation between places (AppNav, tabs)',
    '- Not for a right-click or tap menu on a card (TaskCardContextMenu)',
    '- Not for one action (a `UButton`)',
    '- Not inside a drawer that has no menu primitive (NewCardFlow keeps plain buttons)',
  ].join('\n'),
  alternatives: ['UButton', 'TaskCardContextMenu'],
  theme: 'dropdown-menu',
  stage: 'menu',
  variants: [
    {
      id: 'actions',
      label: 'actions: the task sheet "more" menu',
      ground: 'header',
      props: {
        content: { align: 'end' },
        items: [
          [
            { label: { $t: 'task.contextMenu.copyTitle' }, icon: 'i-lucide-list-checks' },
            { label: { $t: 'task.contextMenu.duplicate' }, icon: 'i-lucide-plus' },
          ],
          [{ label: { $t: 'common.delete' }, color: 'error' }],
        ],
      },
    },
    {
      id: 'choice',
      label: 'choice: the column sort, one item checked',
      props: {
        items: [
          [{ label: { $t: 'board.sort.groupLabel' }, type: 'label' }],
          [
            { label: { $t: 'board.sort.manual' }, type: 'checkbox', checked: true },
            { label: { $t: 'board.sort.priority' }, type: 'checkbox', checked: false },
            { label: { $t: 'board.sort.created' }, type: 'checkbox', checked: false },
          ],
        ],
      },
    },
  ],
  states: [],
} satisfies CatalogEntry
