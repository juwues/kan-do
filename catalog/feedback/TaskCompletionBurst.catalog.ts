import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/task/TaskCompletionBurst.vue` (the manifest). A one-shot animation has no resting look:
 * the sample plays it over a done card of the sample board (a `card-layer` scene) in a clipped frame (the board clips the pieces, `overflow: clip`),
 * a Replay button mounts it again, and it is marked `data-kd-motion`, so the style fingerprint skips it. The board checks it in context
 * (`timebox-progress-chip`, completion effect specs).
 */
export default {
  component: 'TaskCompletionBurst',
  source: 'app',
  alternatives: [],
  host: 'board',
  screen: '/tasks',
  variants: [
    { id: 'replay', label: 'over a done card', scene: 'card-layer', replay: true, fixture: 'completionBurstCard' },
  ],
  states: [],
} satisfies CatalogEntry
