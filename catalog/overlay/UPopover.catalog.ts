import type { CatalogEntry } from '../types'

/** Nuxt UI UPopover; its entry carries the text (a library component has no doc block). Open on its stage (#1154) under a skeleton trigger. */
export default {
  component: 'UPopover',
  source: 'nuxt-ui',
  kind: 'primitive',
  category: 'overlay',
  description: 'A small floating panel anchored to a trigger, for pickers and short forms next to a control.',
  usage: [
    '- `<UPopover><UButton … /><template #content>…the picker…</template></UPopover>`',
    '- Pickers and short forms next to a control (date picker, topic picker, sync status)',
    '- Position with the `content` prop, size with `:ui` `content`; z-index comes from the theme',
  ].join('\n'),
  avoid: [
    '- Not a modal task (UModal)',
    '- Not a hint (UTooltip)',
    '- Not a menu of commands (UDropdownMenu)',
  ].join('\n'),
  alternatives: ['UTooltip', 'UModal'],
  theme: 'popover',
  stage: 'menu',
  variants: [
    { id: 'panel', label: 'a short panel next to its trigger', slots: { content: { $t: 'task.contextMenu.customPrompt' } } },
  ],
  states: [],
} satisfies CatalogEntry
