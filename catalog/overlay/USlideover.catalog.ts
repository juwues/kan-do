import type { CatalogEntry } from '../types'

/** Nuxt UI USlideover; its entry carries the text (a library component has no doc block). Docked right in a window crop (#1154). */
export default {
  component: 'USlideover',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'overlay',
  description: 'A panel that slides in from the right edge.',
  usage: [
    '- `<USlideover v-model:open="open" :title="t(\'…\')">…</USlideover>`',
    '- Only inside `ResponsiveOverlay` (the task sheet on desktop), width `SHEET_WIDTH`',
    '- Its overlay is the shared scrim (the cards behind fade back)',
  ].join('\n'),
  avoid: [
    '- Not a general dialog (UModal)',
    '- Not used directly in feature code',
    '- Not directly: `ResponsiveOverlay` renders it on desktop and `UDrawer` on a phone',
  ].join('\n'),
  alternatives: ['ResponsiveOverlay', 'UModal', 'UDrawer'],
  theme: 'slideover',
  stage: 'window',
  variants: [
    { id: 'panel', label: 'title and body (the theme default width)', props: { title: { $t: 'common.settings' } }, slots: { body: { $t: 'task.contextMenu.customPrompt' } } },
  ],
  states: [],
} satisfies CatalogEntry
