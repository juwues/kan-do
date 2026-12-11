import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of the component (the manifest). Renders from a data-folder
 * fixture (#1162): its "Jetzt sichern" and reload run the fixture's actions, which do nothing; "Wiederherstellen" only emits.
 */
export default {
  component: 'DataBackupList',
  source: 'app',
  alternatives: ['ListRow'],
  screen: '/settings/data',
  variants: [{ id: 'list', label: 'ten backups (other device, unreadable, newer app)', fixture: 'dataFolderBackups' }],
  states: [
    { id: 'error', state: 'error', label: 'list and daily backup failed', fixture: 'dataFolderBackupsFailed' },
  ],
  content: [
    { id: 'empty', case: 'empty', label: 'no backup yet', fixture: 'dataFolderBackupsEmpty' },
  ],
} satisfies CatalogEntry
