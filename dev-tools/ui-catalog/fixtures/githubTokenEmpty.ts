import type { CatalogFixture } from '../useCatalog'
import { provideGithubTokensFixture } from '../githubTokensFixture'

/** No token stored (#1163): the paste field and the link that creates one. */
const fixture: CatalogFixture = () => {
  provideGithubTokensFixture({})
  return {}
}
export default fixture
