import type { CatalogEntry } from '../types'

/**
 * Nuxt UI alert: the one inline notice (a failure or a state inside a flow, the system notice). The matrix is read from
 * the merged theme, so the role contrast steps of `app.config.ts` show here as well. One frame: the flat alert, no ring.
 */
export default {
  component: 'UAlert',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'feedback',
  description: 'The inline notice: a short message with an optional title, icon and actions.',
  usage: [
    '- `<UAlert color="error" variant="flat" icon="i-lucide-circle-x" role="alert" :description="t(\'…\')" />`',
    '- `variant="flat"`, the one notice frame (the role\'s wash, no ring), with `color` `error` for a failure, `warning` for "needs attention", `info` for a hint, `success` for a confirmed good result, `neutral` for a quiet result',
    '- The call site sets `role` (`alert` for a failure that appears, `status` for a state) and `data-testid`',
    '- Text goes into `description` (and `title` when a second line helps)',
    '- A system notice with actions is `orientation="horizontal"` (DataStorageNotice)',
    '- The flat note, one quiet line above the content (the trash note, DataStorageNotice), is the same `variant="flat"`, a line high; never `ring-0` or `py-3` at the call site',
    '- The flat notice may add a `title` above the description, an `icon` and an action pair (NewDayNote, NewDayTimeNote): pass `:actions="noticeActions(main, second)"` (`lib/noticeActions.ts`), the main action soft and the second ghost at the standard button height (36 px, 48 px on a phone); never set their `variant` or `color` at the call site',
  ].join('\n'),
  avoid: [
    '- Not for a field\'s own error (`UFormField` `error`)',
    '- Not for a reaction to an action that passes by (a toast, raised with `useToast`)',
    '- No hand-built tinted box or coloured `<p role="alert">` line next to it',
    '- Not for an empty list\'s one sentence (`EmptyNote`)',
  ].join('\n'),
  alternatives: ['EmptyNote'],
  theme: 'alert',
  matrix: {
    axes: ['color', 'variant'],
    props: { icon: 'i-lucide-info', description: { $t: 'settings.data.backups.loadFailed' } },
  },
  variants: [
    { id: 'failure', label: 'failure line (error)', props: { color: 'error', variant: 'flat', icon: 'i-lucide-circle-x', role: 'alert', description: { $t: 'feedback.screenshot.failed' } } },
    { id: 'title-description', label: 'title and description', props: { color: 'warning', variant: 'flat', icon: 'i-lucide-triangle-alert', title: { $t: 'sync.warning.title' }, description: { $t: 'settings.data.backups.loadFailed' } } },
    { id: 'flat-note', label: 'flat note (quiet line above the content)', props: { color: 'neutral', variant: 'flat', icon: 'i-lucide-info', description: { $t: 'settings.data.backups.loadFailed' } } },
    { id: 'flat-actions', label: 'flat notice with title, description and an action pair (main soft, second ghost)', props: { color: 'neutral', variant: 'flat', orientation: 'horizontal', icon: 'i-lucide-sunrise', title: { $t: 'board.newDayNote.title' }, description: { $t: 'board.newDayNote.description' }, actions: [{ label: { $t: 'board.newDayNote.start' }, color: 'neutral', variant: 'soft', size: 'xs' }, { label: { $t: 'board.newDayNote.close' }, color: 'neutral', variant: 'ghost', size: 'xs' }] } },
    { id: 'actions', label: 'with an action and close', props: { color: 'warning', variant: 'flat', orientation: 'horizontal', icon: 'i-lucide-triangle-alert', title: { $t: 'sync.warning.title' }, close: true, actions: [{ label: { $t: 'common.close' }, color: 'neutral', variant: 'soft', size: 'xs' }] } },
  ],
  states: [
    { id: 'error', state: 'error', props: { color: 'error', variant: 'flat', icon: 'i-lucide-circle-x', role: 'alert', description: { $t: 'settings.data.backups.loadFailed' } } },
  ],
  content: [
    { id: 'long-text', case: 'long-text', label: 'long German text', props: { color: 'warning', variant: 'flat', icon: 'i-lucide-triangle-alert', title: { $t: 'sync.warning.title' }, description: { $t: 'board.dropToComplete' } } },
  ],
} satisfies CatalogEntry
