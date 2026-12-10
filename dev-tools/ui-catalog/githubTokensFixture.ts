/**
 * @module githubTokensFixture
 * @description The GitHub token fixture of the `/ui` catalog (#1163): a `GithubTokens` (the return type of
 * `useGithubTokens`) built from fixed rows, provided under `GITHUB_TOKENS_OVERRIDE_KEY` to the sample below it.
 * `GithubTokenRow` renders from it on the web, never from the Keychain, `useSecrets` or the GitHub proxy command.
 * @responsibility
 * - Hold the two rows of the sample alone (a stored token shows its last four characters, never a value)
 * - Keep every action inert: no `useSecrets`, no `github_request`, no toast; a save or test resolves without changing a row
 * - Call inside a component setup only (a fixture runs in the sample's setup): `provide` needs one
 *
 * Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { provide, reactive, ref } from 'vue'
import { GITHUB_TOKENS_OVERRIDE_KEY, showRow, type GithubTokens, type TokenRow } from '~/composables/useGithubTokens'
import type { GithubSecretEntry } from '~/lib/secrets'

/** A row with no token: what a fresh install shows. */
const emptyRow = (): TokenRow => ({
  present: false, last4: null, rejected: false, valid: false, checking: false, problem: null, removed: false, upload: 'idle', source: 'keychain',
})

export interface GithubTokensFixture {
  updates?: Partial<TokenRow>
  feedback?: Partial<TokenRow>
}

const resolved = <T>(value: T) => async (..._args: unknown[]): Promise<T> => value

/** Builds the fixture's `GithubTokens` (exported for its tests; samples use `provideGithubTokensFixture`). */
export function createGithubTokensFixture(fixture: GithubTokensFixture = {}): GithubTokens {
  const rows = reactive<Record<GithubSecretEntry, TokenRow>>({
    'github-updates': { ...emptyRow(), ...fixture.updates },
    'github-feedback': { ...emptyRow(), ...fixture.feedback },
  })
  return {
    rows,
    loaded: ref(true),
    keychainUnavailable: ref(false),
    load: resolved(undefined),
    save: resolved(false),
    test: resolved(undefined),
    checkOnOpen: resolved(undefined),
    remove: () => {},
    probeUpload: resolved(undefined),
    showRow: (entry: GithubSecretEntry) => showRow(entry, rows),
  }
}

/** Provides a GitHub token fixture to the sample below the calling setup (a catalog fixture's body). */
export function provideGithubTokensFixture(fixture: GithubTokensFixture = {}): GithubTokens {
  const tokens = createGithubTokensFixture(fixture)
  provide(GITHUB_TOKENS_OVERRIDE_KEY, tokens)
  return tokens
}
