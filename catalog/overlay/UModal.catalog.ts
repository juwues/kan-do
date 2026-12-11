import type { CatalogEntry } from '../types'

/** Nuxt UI UModal; its entry carries the text (a library component has no doc block). Open in a window crop (#1154). */
export default {
  component: 'UModal',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'overlay',
  description: 'A centred dialog on a scrim, the library modal behind AppDialog and ResponsiveOverlay.',
  usage: [
    '- `<UModal v-model:open="open" :title="t(\'…\')">…</UModal>`',
    '- Only inside `AppDialog` (which names the width) or, for a dialog that must be a drawer on a phone, `ResponsiveOverlay`; a call site renders those',
    '- The footer is right-aligned by the theme',
  ].join('\n'),
  avoid: [
    '- Never bare in a component or page (AppDialog)',
    '- Not for a hint on hover (UTooltip), a small menu next to a control (UPopover) or an inline notice (UAlert)',
    '- No ad-hoc max-width classes and no identity classes in `:ui` (they belong in the theme)',
    '- Not for a dialog that turns into a drawer on a phone (`ResponsiveOverlay`, which renders `UDrawer` and `USlideover`)',
  ].join('\n'),
  alternatives: ['ResponsiveOverlay', 'UDrawer', 'USlideover'],
  theme: 'modal',
  stage: 'window',
  variants: [
    { id: 'dialog', label: 'title, body and footer (the theme default width)', props: { title: { $t: 'common.settings' }, description: { $t: 'whatsNew.description' } }, slots: { body: { $t: 'task.contextMenu.customPrompt' } }, actions: [{ $t: 'common.cancel' }, { $t: 'common.save' }] },
  ],
  states: [],
} satisfies CatalogEntry
