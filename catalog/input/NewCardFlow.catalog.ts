import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/board/NewCardFlow.vue` (the manifest). On a menu
 * stage in the board sample host (#1164): a start state (`newCardFlowFixture.ts`) puts the card on a step the app reaches
 * only after the title's create, and with it the card creates, edits and toasts nothing. Timebox's full list is a
 * popover, at the 390 px choice the drawer. The save target is AddTargetSwitch's own entry.
 */
export default {
  component: 'NewCardFlow',
  source: 'app',
  alternatives: ['ChoiceChip', 'TaskDraftCard'],
  screen: '/tasks',
  host: 'board',
  stage: 'menu',
  opens: 'mount',
  variants: [
    { id: 'title', label: 'title step, a title typed', fixture: 'newCardFlowTitle' },
    { id: 'topic', label: 'Thema: the combobox list open', fixture: 'newCardFlowTopic' },
    { id: 'timebox', label: 'Timebox: the pills', fixture: 'newCardFlowTimebox' },
    { id: 'timebox-list', label: 'Timebox: the full list (popover; drawer at 390 px)', fixture: 'newCardFlowTimeboxList' },
  ],
  states: [],
} satisfies CatalogEntry
