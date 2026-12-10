import type { CatalogFixture } from '../useCatalog'
import { provideGithubTokensFixture } from '../githubTokensFixture'

/** A stored token that passed its check (#1163). */
const fixture: CatalogFixture = () => {
  provideGithubTokensFixture({ updates: { present: true, last4: '4f2a', valid: true } })
  return {}
}
export default fixture
