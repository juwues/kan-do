import type { CatalogFixture } from '../useCatalog'
import { provideFeedbackFixture } from '../feedbackFixture'

/** A failed relay send (#1165): the calm inline error and "Erneut senden"; the draft survives. */
const fixture: CatalogFixture = () => {
  provideFeedbackFixture({ step: 'review', route: 'relay', screenshot: 'flat', problem: 'relayServer' })
  return {}
}
export default fixture
