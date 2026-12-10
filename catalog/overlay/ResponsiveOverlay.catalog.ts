import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). Open in a window crop (#1154); the 390 px choice shows the bottom drawer of both. */
export default {
  component: 'ResponsiveOverlay',
  source: 'app',
  alternatives: ['UModal', 'UDrawer', 'USlideover'],
  stage: 'window',
  variants: [
    { id: 'modal', label: 'modal from 768 px (the day close)', props: { title: { $t: 'commandPalette.dayClose' }, desktop: 'modal' }, slots: { body: { $t: 'sync.warning.untouched' } }, actions: [{ $t: 'common.cancel' }, { $t: 'common.apply' }] },
    { id: 'slideover', label: 'slideover from 768 px (the task sheet)', props: { title: { $t: 'commandPalette.addTask' }, desktop: 'slideover' }, slots: { body: { $t: 'task.contextMenu.customPrompt' } } },
  ],
  states: [],
} satisfies CatalogEntry
