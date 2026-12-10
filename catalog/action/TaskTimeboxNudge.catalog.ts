import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/task/TaskTimeboxNudge.vue` (the manifest). The layer sits over a Jetzt card
 * of the sample board (a `card-layer` scene, #1155): the fixture asks for the nudge in the sample's own board store, the countdown is held at its start,
 * and an answer or Escape ends the layer and asks again, so it can be tried out. The answer lands in the sample's task, never in the app's.
 * Its minute chips and icon controls are ChoiceChip (#72); `timebox-nudge.spec.ts` exercises it on the board.
 */
export default {
  component: 'TaskTimeboxNudge',
  source: 'app',
  alternatives: ['UButton'],
  host: 'board',
  screen: '/tasks',
  variants: [
    { id: 'over-card', label: 'over a Jetzt card without a timebox', scene: 'card-layer', fixture: 'timeboxNudgeCard' },
  ],
  states: [],
} satisfies CatalogEntry
