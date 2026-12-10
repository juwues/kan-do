import type { CatalogFixture } from '../useCatalog'
import { provideFeedbackFixture } from '../feedbackFixture'

/** The annotate step (#1165): the captured screenshot with a rectangle and a redaction, the three tools and the mask toggle. */
const fixture: CatalogFixture = () => {
  provideFeedbackFixture({ step: 'annotate', screenshot: 'raw' })
  return {}
}
export default fixture
