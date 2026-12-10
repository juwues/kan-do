import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/notion/setup/wizard/WizardController.vue` (the manifest). Rendered in the
 * board sample host with a fixture client for the wizard's reads (#1163, `useNotionSetupApi`'s seam): no request reaches Notion's proxy routes,
 * and its buttons do nothing (`inertActions`). The steps after the mapping (custom properties, priority, status) follow on Weiter: see their own entries.
 */
export default {
  component: 'WizardController',
  source: 'app',
  alternatives: ['MappingStep'],
  host: 'board',
  screen: '/settings/notion',
  inertActions: true,
  variants: [
    { id: 'token', label: 'token step (first setup)', fixture: 'notionSetupFresh' },
    { id: 'token-broken', label: 'token step, broken connection: repair notice', props: { broken: true }, fixture: 'notionSetupBroken' },
    { id: 'database', label: 'database step (token known; the fixture lists one database)', props: { token: 'ntn_fixture_token_0000' }, fixture: 'notionSetupFresh' },
    { id: 'mapping', label: 'mapping step (settings mode, stored connection)', props: { mode: 'settings' }, fixture: 'notionSetupConfigured' },
  ],
  states: [],
} satisfies CatalogEntry
