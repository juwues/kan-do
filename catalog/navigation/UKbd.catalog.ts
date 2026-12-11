import type { CatalogEntry } from '../types'

/** Nuxt UI keyboard key (#73): the shortcut hints of the command palette and the more panel. */
export default {
  component: 'UKbd',
  source: 'nuxt-ui',
  kind: 'primitive',
  category: 'navigation',
  description: 'A keycap for a keyboard shortcut hint.',
  usage: [
    '- `<UKbd value="meta" />`',
    '- Shortcut hints beside a command (`kbds` of the command palette, the more panel), the default variant and size',
    '- `value` takes the key name (`meta`, `enter`, `arrowup`) so the platform symbol follows (⌘ on macOS, Ctrl elsewhere)',
    '- The hint of an action inside a flow (NewCardFlow) is a plain `<kbd>` that shows on fine pointers only',
  ].join('\n'),
  avoid: [
    '- Not for a shortcut that has no visible action',
    '- Not on a phone (there is no keyboard)',
    '- Not as a button',
    '- Not for the palette that lists shortcuts (`UCommandPalette`, `CommandPalette`)',
  ].join('\n'),
  alternatives: ['CommandPalette', 'UCommandPalette'],
  theme: 'kbd',
  matrix: { axes: ['variant', 'size'], props: { value: 'enter' } },
  variants: [
    { id: 'combo', label: 'a key combination (meta + K)', props: { value: 'meta' }, slot: 'K' },
  ],
  states: [],
} satisfies CatalogEntry
