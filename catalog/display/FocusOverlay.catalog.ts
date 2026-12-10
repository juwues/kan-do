import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). On a window stage (#1164) the
 * stand-in `FocusOverlayOnBoard` lays the real overlay over a small board of the sample's demo tasks: the Jetzt card lit
 * in its pool, Offen under the veil.
 */
export default {
  component: 'FocusOverlay',
  source: 'app',
  alternatives: [],
  screen: '/tasks',
  host: 'board',
  stage: 'window',
  opens: 'mount',
  sample: 'FocusOverlayOnBoard',
  variants: [
    { id: 'mouse', label: 'on, over the Jetzt card (mouse: never takes a pointer event)', props: { on: true } },
    { id: 'touch', label: 'touch: takes the tap that hides it', props: { on: true, touch: true } },
  ],
  states: [],
} satisfies CatalogEntry
