import type { CatalogFixture } from '../useCatalog'
import { provideGithubTokensFixture } from '../githubTokensFixture'

/** The feedback token (#1163): only while one is stored; with the screenshot-upload check. */
const fixture: CatalogFixture = () => {
  provideGithubTokensFixture({ feedback: { present: true, last4: '9c1d', valid: true, upload: 'allowed' } })
  return {}
}
export default fixture
