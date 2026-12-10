import type { CatalogEntry } from '../types'

/** Nuxt UI UPopover; its entry carries the text (a library component has no doc block). Open on its stage (#1154) under a skeleton trigger. */
export default {
  component: 'UPopover',
  source: 'nuxt-ui',
  kind: 'primitive',
  category: 'overlay',
  description: 'A small floating panel anchored to a trigger, closed by Esc or an outside click.',
  usage: 'Pickers and short forms next to a control (date picker, topic picker, sync status); position with the content prop, size with :ui content. z-index comes from the theme.',
  avoid: 'Not a modal task (UModal), not a hint (UTooltip) and not a menu of commands (UDropdownMenu).',
  alternatives: ['UTooltip', 'UModal'],
  theme: 'popover',
  stage: 'menu',
  variants: [
    { id: 'panel', label: 'a short panel next to its trigger', slots: { content: { $t: 'task.contextMenu.customPrompt' } } },
  ],
  states: [],
} satisfies CatalogEntry
