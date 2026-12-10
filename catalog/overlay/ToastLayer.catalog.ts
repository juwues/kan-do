import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). */
export default {
  component: 'ToastLayer',
  source: 'app',
  alternatives: ['ResponsiveOverlay', 'AppDialog'],
  sampleNote: "renders nothing of its own: it registers the place inside an open modal where the app's one toaster renders (#991, the module-level layer stack of `useToastLayer`), so a sample would move the running app's toaster; #1164 brings it on an overlay stage with a seam. Its hosts are the modal shells (TaskMorphShell, ResponsiveOverlay, AppDialog).",
  states: [],
} satisfies CatalogEntry
