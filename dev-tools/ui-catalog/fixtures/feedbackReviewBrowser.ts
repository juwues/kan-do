import type { CatalogFixture } from '../useCatalog'
import { provideFeedbackFixture } from '../feedbackFixture'

/** The review step with no relay and no token (#1165): "Auf GitHub öffnen" with the prefilled link, the image on the clipboard. */
const fixture: CatalogFixture = () => {
  provideFeedbackFixture({ step: 'review', route: 'browser', screenshot: 'flat' })
  return {}
}
export default fixture
