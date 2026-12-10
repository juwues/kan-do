import type { CatalogFixture } from '../useCatalog'
import { provideFeedbackFixture } from '../feedbackFixture'

/** The empty form (#1165): "Weiter" is disabled until there is a title; the screenshot block offers "Screenshot hinzufügen". */
const fixture: CatalogFixture = () => {
  provideFeedbackFixture({ step: 'form', filled: false })
  return {}
}
export default fixture
