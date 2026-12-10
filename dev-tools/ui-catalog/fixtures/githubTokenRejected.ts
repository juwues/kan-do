import type { CatalogFixture } from '../useCatalog'
import { provideGithubTokensFixture } from '../githubTokensFixture'

/** A stored token GitHub answered 401 for (#1163): the rejected state with the field to replace it. */
const fixture: CatalogFixture = () => {
  provideGithubTokensFixture({ updates: { present: true, last4: '4f2a', rejected: true } })
  return {}
}
export default fixture
