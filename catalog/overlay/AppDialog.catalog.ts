import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). Each example is open in a window crop (#1154) in one named width. */
export default {
  component: 'AppDialog',
  source: 'app',
  alternatives: ['ResponsiveOverlay', 'UModal', 'UDrawer'],
  stage: 'window',
  variants: [
    { id: 'sm', label: 'sm: confirmation', props: { size: 'sm', title: { $t: 'sync.warning.title' }, description: { $t: 'whatsNew.description' } }, slots: { body: { $t: 'sync.warning.untouched' } }, actions: [{ $t: 'common.cancel' }, { $t: 'common.apply' }] },
    { id: 'md', label: 'md (default): form', props: { title: { $t: 'settings.data.modal.title' }, description: { $t: 'whatsNew.description' } }, slots: { body: { $t: 'task.contextMenu.customPrompt' } }, actions: [{ $t: 'common.cancel' }, { $t: 'common.save' }] },
    { id: 'lg', label: 'lg: wide content', props: { size: 'lg', title: { $t: 'whatsNew.title' }, description: { $t: 'whatsNew.description' } }, slots: { body: { $t: 'commandPalette.noCardHint' } }, actions: [{ $t: 'common.close' }] },
  ],
  states: [
    { id: 'hidden-description', state: 'open', label: 'description for screen readers only', props: { size: 'sm', hideDescription: true, title: { $t: 'whatsNew.title' }, description: { $t: 'whatsNew.description' } }, slots: { body: { $t: 'whatsNew.description' } } },
  ],
} satisfies CatalogEntry
