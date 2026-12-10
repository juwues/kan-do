import type { CatalogFixture } from '../useCatalog'
import { useBoardStore } from '~/store/board'
import { provideDataFolderFixture } from '../dataFolderFixture'

/** Export and import while Todoist is connected in the sample's own board store (#1162, host `board`): the web sentence names this browser's tokens. */
const fixture: CatalogFixture = () => {
  useBoardStore().setSources({ connected: ['todoist'], default: 'local' })
  provideDataFolderFixture()
  return {}
}
export default fixture
