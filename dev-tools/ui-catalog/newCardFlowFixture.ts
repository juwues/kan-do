/**
 * @module newCardFlowFixture
 * @description The new-card fixtures of the `/ui` catalog (#1164): a start state for NewCardFlow (`useNewCardFlowPreview`),
 * provided under `NEW_CARD_FLOW_PREVIEW_KEY` to the sample below it, so the card stands on a step the app reaches only
 * after a create. With it the card creates, edits and toasts nothing; its suggestions come from the sample's demo board
 * (`host: 'board'`).
 *
 * Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { provide } from 'vue'
import { NEW_CARD_FLOW_PREVIEW_KEY, type NewCardFlowPreview } from '~/composables/useNewCardFlowPreview'

/** The title every new-card sample has typed. */
export const FIXTURE_NEW_CARD_TITLE = 'Angebot Gartenhaus schreiben'

/** Provides a new-card start state to the sample below the calling setup (a catalog fixture's body). */
export function provideNewCardFlowFixture(preview: Omit<NewCardFlowPreview, 'title'> & { title?: string }): NewCardFlowPreview {
  const value = { title: FIXTURE_NEW_CARD_TITLE, ...preview }
  provide(NEW_CARD_FLOW_PREVIEW_KEY, value)
  return value
}
