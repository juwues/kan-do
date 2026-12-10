import type { CatalogEntry } from '../types'

/**
 * Description, usage and avoid come from the doc block of `components/task/AddTargetSwitch.vue` (the manifest). On a menu
 * stage (#1164) the stand-in `AddTargetSwitchInFooter` puts the real switch on the foot line of a skeleton add sheet, its
 * list open upward; the sources come from an add-target fixture (`addTargetFixture.ts`), never the board's or the route's.
 */
export default {
  component: 'AddTargetSwitch',
  source: 'app',
  alternatives: ['TaskPropertySelect'],
  screen: '/tasks',
  stage: 'menu',
  sample: 'AddTargetSwitchInFooter',
  variants: [
    { id: 'two', label: 'two sources: Lokal and Notion (the default)', fixture: 'addTargetTwo' },
    { id: 'attention', label: 'Notion cannot sync now, Lokal the default (Todoist and Reminders connected: they cannot create, so they are not listed)', fixture: 'addTargetAttention' },
  ],
  states: [],
} satisfies CatalogEntry
