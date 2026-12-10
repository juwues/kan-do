import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). ToastLayer renders nothing of its
 * own: the stand-in `ToastLayerInDialog` (#1164) opens an AppDialog in a window crop and renders one fixture toast into its
 * layer with a toast provider of its own, never through the app's toaster (whose toasts and layer stack stay untouched).
 */
export default {
  component: 'ToastLayer',
  source: 'app',
  alternatives: ['ResponsiveOverlay', 'AppDialog'],
  stage: 'window',
  sample: 'ToastLayerInDialog',
  variants: [
    {
      id: 'undo',
      label: 'a toast with its action over an open dialog',
      props: { title: { $t: 'task.contextMenu.setTimebox' }, description: { $t: 'task.contextMenu.customPrompt' }, toast: { title: { $t: 'task.subtasks.deleted' }, action: { $t: 'common.undo' } } },
      slots: { body: { $t: 'task.contextMenu.minutesUnit' } },
      actions: [{ $t: 'common.cancel' }, { $t: 'common.save' }],
    },
    {
      id: 'error',
      label: 'an error toast over an open dialog',
      props: { size: 'sm', title: { $t: 'sync.warning.title' }, description: { $t: 'sync.warning.untouched' }, toast: { title: { $t: 'errors.title.error' }, description: { $t: 'errors.copyTitleFailed' }, color: 'error', icon: 'i-ph-warning' } },
      slots: { body: { $t: 'sync.warning.choiceNoHint' } },
      actions: [{ $t: 'common.cancel' }, { $t: 'common.apply' }],
    },
  ],
  states: [],
} satisfies CatalogEntry
