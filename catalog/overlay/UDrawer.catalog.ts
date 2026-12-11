import type { CatalogEntry } from '../types'

/** Nuxt UI UDrawer; its entry carries the text (a library component has no doc block). At the bottom of a window crop (#1154). */
export default {
  component: 'UDrawer',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'overlay',
  description: 'A panel that slides up from the bottom edge (a bottom sheet) on a phone.',
  usage: [
    '- `<UDrawer v-model:open="open" :title="t(\'…\')">…</UDrawer>`',
    '- Only through `ResponsiveOverlay` (below 768 px its bottom sheet); `TopicEditorHost` uses it on a phone and is an inline panel from 768 px',
    '- The theme sets scrim and z-index',
  ].join('\n'),
  avoid: [
    '- Not a desktop dialog (UModal)',
    '- Not a persistent side panel',
    '- Not used directly: `ResponsiveOverlay` picks it on a phone and `USlideover` is the desktop side sheet',
  ].join('\n'),
  alternatives: ['ResponsiveOverlay', 'UModal', 'USlideover'],
  theme: 'drawer',
  stage: 'window',
  variants: [
    { id: 'sheet', label: 'bottom sheet with a title and body', props: { title: { $t: 'common.settings' } }, slots: { body: { $t: 'task.contextMenu.customPrompt' } } },
  ],
  states: [],
} satisfies CatalogEntry
