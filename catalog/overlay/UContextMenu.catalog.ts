import type { CatalogEntry } from '../types'

/** Nuxt UI UContextMenu; its entry carries the text (a library component has no doc block). Opened on its stage (#1154) by a right-click at a skeleton card. */
export default {
  component: 'UContextMenu',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'overlay',
  description: 'A menu of actions that opens at the pointer on right-click or long-press.',
  usage: [
    '- `<UContextMenu :items="items"><div>…the row or card…</div></UContextMenu>`',
    '- Wrapping a row or card that has quick actions (the task card)',
    '- Items carry icons from `lib/icons.ts`; a destructive item uses the error colour',
  ].join('\n'),
  avoid: [
    '- Not the only way to reach an action: it is invisible until used, so every action also has a visible control',
    '- Not a dropdown from a button (UDropdownMenu)',
    '- On a task card it is `TaskCardContextMenu`',
    '- Not for a picker or a short form next to a control (`UPopover`)',
  ].join('\n'),
  alternatives: ['TaskCardContextMenu', 'UPopover'],
  theme: 'context-menu',
  stage: 'menu',
  opens: 'contextmenu',
  variants: [
    {
      id: 'actions',
      label: 'actions with icons and a destructive one',
      ground: 'card',
      props: {
        items: [
          [
            { label: { $t: 'task.contextMenu.openDetails' }, icon: 'i-lucide-info' },
            { label: { $t: 'task.contextMenu.startNow' }, icon: 'i-lucide-timer' },
            { label: { $t: 'task.contextMenu.duplicate' }, icon: 'i-lucide-plus' },
          ],
          [{ label: { $t: 'common.delete' }, color: 'error' }],
        ],
      },
    },
  ],
  states: [],
} satisfies CatalogEntry
