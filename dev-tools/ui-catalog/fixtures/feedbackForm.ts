import type { CatalogFixture } from '../useCatalog'
import { provideFeedbackFixture } from '../feedbackFixture'

/** The form step with a title, a description, a picked element and the screenshot (#1165), on the relay route (the everyday one). */
const fixture: CatalogFixture = () => {
  provideFeedbackFixture({ step: 'form', screenshot: 'flat' })
  return {}
}
export default fixture
