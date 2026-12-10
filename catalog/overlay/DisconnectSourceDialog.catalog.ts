import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). Open in a window crop (#1154) in
 * the board sample host, which holds a connected Todoist (the fixture) in its own stores; its buttons never run there.
 */
export default {
  component: 'DisconnectSourceDialog',
  source: 'app',
  alternatives: ['UModal'],
  screen: '/settings',
  host: 'board',
  stage: 'window',
  variants: [{ id: 'default-source', label: 'disconnect the default source', fixture: 'connectedSource' }],
  states: [],
} satisfies CatalogEntry
