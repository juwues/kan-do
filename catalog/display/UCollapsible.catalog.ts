import type { CatalogEntry } from '../types'

export default {
  component: 'UCollapsible',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'display',
  description: 'A trigger that shows or hides a block of content.',
  usage: [
    '- `<UCollapsible><UButton … /><template #content>…the revealed part…</template></UCollapsible>`',
    '- A secondary detail the user opens on purpose (the task sheet metadata)',
    '- The default slot is the trigger, `content` the revealed part',
  ].join('\n'),
  avoid: [
    '- Not a tab set (UTabs)',
    '- Not a modal',
    '- A disclosure tile with its own heading structure is StatsTile',
  ].join('\n'),
  alternatives: ['StatsTile'],
  theme: 'collapsible',
  variants: [
    { id: 'closed', props: {  }, slot: { $t: 'common.save' } },
  ],
  states: [
    { id: 'open', state: 'open', props: {  }, slot: { $t: 'common.save' }, open: true },
  ],
} satisfies CatalogEntry
