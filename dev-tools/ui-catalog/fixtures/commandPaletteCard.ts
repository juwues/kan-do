import type { CatalogFixture } from '../useCatalog'
import { provideCommandPaletteFixture } from '../commandPaletteFixture'
import { useTasksStore } from '~/store/tasks'

/** The palette opened with the sample's first Offen card focused (#1164, host `board`): the card's groups first. */
const fixture: CatalogFixture = ({ t }) => {
  provideCommandPaletteFixture({ t, task: useTasksStore().tasksOpen[0] ?? null })
  return {}
}
export default fixture
