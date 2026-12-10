import type { CatalogFixture } from '../useCatalog'
import { provideFeedbackFixture } from '../feedbackFixture'

/** The review step on the relay route (#1165): the lines that are sent, the retention notice and the consent box, unticked, so "Feedback senden" is disabled. */
const fixture: CatalogFixture = () => {
  provideFeedbackFixture({ step: 'review', route: 'relay', screenshot: 'flat' })
  return {}
}
export default fixture
