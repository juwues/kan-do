import type { CatalogFixture } from '../useCatalog'
import { provideAddTargetFixture } from '../addTargetFixture'

/**
 * Notion connected but unable to sync right now, Lokal the default (#1164): the heads-up caption on Notion, "Standard" on
 * Lokal. Todoist and Reminders are connected too and stay out of the list: they cannot create tasks (`SOURCE_CAPABILITIES`),
 * so no board shows three targets today.
 */
const fixture: CatalogFixture = () => {
  provideAddTargetFixture({ connected: ['notion', 'todoist', 'reminders'], default: 'local', attention: ['notion'] })
  return {}
}
export default fixture
