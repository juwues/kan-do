import type { CatalogFixture } from '../useCatalog'
import { provideGithubTokensFixture } from '../githubTokensFixture'

/** A token in the Keychain that was not checked yet (#1163): its last four characters, "Testen" and "Entfernen". */
const fixture: CatalogFixture = () => {
  provideGithubTokensFixture({ updates: { present: true, last4: '4f2a' } })
  return {}
}
export default fixture
