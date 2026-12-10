import type { CatalogFixture } from '../useCatalog'
import { provideFeedbackFixture } from '../feedbackFixture'

/** The review step with the owner's token (#1165): "Als Issue senden", the image goes into the repository. */
const fixture: CatalogFixture = () => {
  provideFeedbackFixture({ step: 'review', route: 'token', screenshot: 'flat' })
  return {}
}
export default fixture
