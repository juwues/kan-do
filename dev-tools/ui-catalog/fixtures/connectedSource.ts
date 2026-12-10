import type { CatalogFixture } from '../useCatalog'
import { useBoardStore } from '~/store/board'

/**
 * Todoist connected and the default source in the sample's own board store (host `board`), as the `source` prop: the
 * disconnect dialog states its plan from it. Its buttons never run on a stage (the activation guard, #1154 D3).
 */
const fixture: CatalogFixture = () => {
  useBoardStore().setSources({ connected: ['todoist'], default: 'todoist' })
  return { source: 'todoist' }
}
export default fixture
