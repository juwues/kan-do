import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/CommandPalette.vue` (the manifest). In a window crop
 * in the board sample host (#1164): a palette fixture (`commandPaletteFixture.ts`) opens it with the app's own command
 * groups and inert actions; the app's palette (its open state, the shortcut, the focused card) stays closed and untouched.
 * `command-palette.spec.ts` covers empty, loading and the hints.
 */
export default {
  component: 'CommandPalette',
  source: 'app',
  alternatives: ['UCommandPalette', 'UKbd'],
  screen: '/tasks',
  host: 'board',
  stage: 'window',
  opens: 'mount',
  variants: [
    { id: 'board', label: 'opened on the board, no card focused', fixture: 'commandPaletteBoard' },
    { id: 'card', label: 'a card focused: its actions first', fixture: 'commandPaletteCard' },
  ],
  states: [],
} satisfies CatalogEntry
