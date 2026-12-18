import type { CatalogEntry } from '../types'

/** Nuxt UI UTooltip; its entry carries the text (a library component has no doc block). Open on its stage (#1154) under a skeleton trigger. */
export default {
  component: 'UTooltip',
  source: 'nuxt-ui',
  kind: 'primitive',
  category: 'overlay',
  description: 'A one-line label that appears on hover or focus of its trigger.',
  usage: [
    '- `<UTooltip :text="t(\'…\')"><UButton icon="i-lucide-ellipsis" square :aria-label="t(\'…\')" /></UTooltip>`',
    '- Names an icon-only control or adds a shortcut hint (`kbds`)',
    '- The trigger keeps its own `aria-label`',
  ].join('\n'),
  avoid: [
    '- Not for information the user needs to proceed (put it on the page)',
    '- Not on touch-only controls',
    '- Not for long text',
    '- Not for a form or a picker (`UPopover`)',
  ].join('\n'),
  alternatives: ['UPopover'],
  theme: 'tooltip',
  stage: 'menu',
  variants: [
    { id: 'text', label: 'with text', props: { text: { $t: 'common.settings' } } },
    { id: 'kbds', label: 'with shortcut', props: { text: { $t: 'common.settings' }, kbds: ['meta', ','] } },
  ],
  states: [],
} satisfies CatalogEntry
