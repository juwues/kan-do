import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/setup/NotionSetupFlow.vue` (the manifest). Rendered in the board sample
 * host with a fixture client for the wizard's reads and a Notion config and health seeded in the sample's own stores (#1163): no request
 * reaches Notion's proxy routes, nothing touches the Keychain, and its buttons do nothing (`inertActions`). The steps after the mapping
 * (custom properties, priority, status) follow on Weiter: see their own entries.
 */
export default {
  component: 'NotionSetupFlow',
  source: 'app',
  alternatives: ['WizardController'],
  host: 'board',
  hostWide: true,
  screen: '/welcome',
  inertActions: true,
  variants: [
    { id: 'intro', label: 'intro "Vorbereitung" (first setup)', fixture: 'notionSetupFresh' },
    { id: 'token', label: 'token step (no intro)', props: { intro: false }, fixture: 'notionSetupFresh' },
    { id: 'token-broken', label: 'token step, broken connection: repair notice', props: { intro: false, backTarget: 'settings' }, fixture: 'notionSetupBroken' },
    { id: 'database', label: 'database step (stored token; the fixture lists one database)', props: { intro: false }, fixture: 'notionSetupConfigured' },
    { id: 'mapping', label: 'mapping step (settings mode, degraded connection)', props: { mode: 'settings', backTarget: 'settings' }, fixture: 'notionSetupConfigured' },
  ],
  states: [],
} satisfies CatalogEntry
