import type { CatalogFixture } from '../useCatalog'
import { provideFeedbackFixture } from '../feedbackFixture'

/** The annotate step alone (#1165): the fixture screenshot with a rectangle and a redaction; drawing another mark works on the sample's own marks. */
const fixture: CatalogFixture = () => {
  provideFeedbackFixture({ step: 'annotate', screenshot: 'raw' })
  return {}
}
export default fixture
