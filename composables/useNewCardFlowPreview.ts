/**
 * @composable useNewCardFlowPreview
 * @description The `/ui` seam of NewCardFlow (#1164, the module-state seam of #1162 used for a start state): a catalog
 * fixture provides where the card starts (a typed title, a step, an answer, an open list), so the sample shows a step
 * that the app reaches only after a create, without creating anything.
 * @responsibility
 * - Returns the provided start state inside a component setup, else `null`; the app provides none, so its path is the
 *   card as before (title step, empty)
 * - With a start state the card writes nothing: no create, no edit, no toast; it neither focuses itself nor scrolls the page
 *   (NewCardFlow reads it, `tests/components/board/NewCardFlow.preview.spec.ts` proves it)
 * @usage provide(NEW_CARD_FLOW_PREVIEW_KEY, { title: 'Angebot schreiben', step: 'timebox', listOpen: true })
 */
import type { InjectionKey } from 'vue'
import { useModuleStateOverride } from '~/composables/useModuleStateOverride'

/** The question NewCardFlow asks: the title, then its steps. */
export type NewCardFlowStep = 'title' | 'topic' | 'activity' | 'timebox' | 'notes'

export interface NewCardFlowPreview {
  /** The typed title. */
  title: string
  /** The question the card stands on; a step the source or the board has nothing for falls back to the first one there is. */
  step: NewCardFlowStep
  topic?: string | null
  minutes?: number | null
  /** The step's list stands open: Thema and Aktivität's combobox list, Timebox's full list (popover, drawer at 390 px). */
  listOpen?: boolean
}

export const NEW_CARD_FLOW_PREVIEW_KEY: InjectionKey<NewCardFlowPreview> = Symbol('new-card-flow-preview')

export function useNewCardFlowPreview(): NewCardFlowPreview | null {
  return useModuleStateOverride(NEW_CARD_FLOW_PREVIEW_KEY)
}
