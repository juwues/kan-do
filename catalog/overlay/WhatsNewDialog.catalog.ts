import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). Open in a window crop (#1154)
 * from a What's new fixture (#1163, `useWhatsNew`'s seam): the release notes, the last-seen version and the toaster of the app stay untouched.
 */
export default {
  component: 'WhatsNewDialog',
  source: 'app',
  alternatives: ['UpdateDialog', 'UModal'],
  screen: '/settings/updates',
  stage: 'window',
  variants: [
    { id: 'two-versions', label: 'Highlights of two versions since the last one seen', fixture: 'whatsNewTwoVersions' },
    { id: 'empty', label: 're-open without Highlights: one muted line', fixture: 'whatsNewEmpty' },
  ],
  states: [],
} satisfies CatalogEntry
