import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/CommandPalette.vue` (the manifest).
 * No samples: it opens over the board from Cmd/Ctrl+K, reads the task store and the focused card, and runs commands
 * through useCommandPalette; `/ui` has none of them. `command-palette.spec.ts` covers empty, loading and the hints.
 */
export default {
  component: 'CommandPalette',
  source: 'app',
  alternatives: ['UCommandPalette', 'UKbd'],
  screen: '/tasks',
  sampleNote: "opens from Cmd/Ctrl+K over the board through the open state of `useCommandPalette` (module-level) and reads the task store and the focused card: a sample would open the running app's palette, so it is not on an overlay stage yet; #1164 brings it with a seam (command-palette.spec.ts exercises empty, loading and the hints).",
  states: [],
} satisfies CatalogEntry
