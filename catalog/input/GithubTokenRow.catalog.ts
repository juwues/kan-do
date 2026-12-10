import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/settings/GithubTokenRow.vue` (the manifest). Rendered from
 * a token fixture (#1163, `useGithubTokens`' seam): the Keychain, `useSecrets` and GitHub are never reached, and its buttons do nothing (`inertActions`).
 */
export default {
  component: 'GithubTokenRow',
  source: 'app',
  alternatives: ['UFormField', 'UInput'],
  screen: '/settings/github',
  inertActions: true,
  variants: [
    { id: 'stored', label: 'updates token stored, not checked', props: { entry: 'github-updates' }, fixture: 'githubTokenStored' },
    { id: 'valid', label: 'updates token stored and valid', props: { entry: 'github-updates' }, fixture: 'githubTokenValid' },
    { id: 'empty', label: 'no token', props: { entry: 'github-updates' }, fixture: 'githubTokenEmpty' },
    { id: 'rejected', label: 'invalid token (rejected by GitHub)', props: { entry: 'github-updates' }, fixture: 'githubTokenRejected' },
    { id: 'offline', label: 'check could not reach GitHub', props: { entry: 'github-updates' }, fixture: 'githubTokenOffline' },
    { id: 'feedback', label: 'feedback token with the upload check', props: { entry: 'github-feedback' }, fixture: 'githubFeedbackToken' },
  ],
  states: [],
} satisfies CatalogEntry
