import type { CatalogFixture } from '../useCatalog'
import { provideGithubTokensFixture } from '../githubTokensFixture'

/** A stored token whose check could not reach GitHub (#1163): the calm line, not an error. */
const fixture: CatalogFixture = () => {
  provideGithubTokensFixture({ updates: { present: true, last4: '4f2a', problem: 'offline' } })
  return {}
}
export default fixture
