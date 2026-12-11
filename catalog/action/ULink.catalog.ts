import type { CatalogEntry } from '../types'

/** Nuxt UI link (a NuxtLink with active and disabled classes). Text and usage live here: a library component has no doc block. */
export default {
  component: 'ULink',
  source: 'nuxt-ui',
  kind: 'primitive',
  category: 'action',
  description: 'A text link to a page inside the app.',
  usage: [
    '- `<ULink to="/settings/github" class="underline">{{ t(\'…\') }}</ULink>`',
    '- An in-app link inside a sentence (the feedback dialog\'s "Zugang einrichten"): `to` is a route and the caller adds the underline',
    '- Without a `class` it is unstyled apart from the theme\'s active colour',
  ].join('\n'),
  avoid: [
    '- Not for a page outside the app (ExternalLink: it opens the system browser on desktop)',
    '- Not for an action (UButton, `link` variant when it must read as text)',
    '- Not for a settings row (ListRow with `to`)',
  ].join('\n'),
  alternatives: ['ExternalLink', 'UButton'],
  theme: 'link',
  variants: [
    { id: 'default', props: { to: '/tasks', class: 'underline' }, slot: { $t: 'common.settings' } },
    { id: 'active', props: { to: '/tasks', active: true, class: 'underline' }, slot: { $t: 'common.settings' } },
  ],
  states: [
    { id: 'focus', state: 'focus', props: { to: '/tasks', class: 'underline' }, slot: { $t: 'common.settings' } },
    { id: 'disabled', state: 'disabled', props: { to: '/tasks', disabled: true, class: 'underline' }, slot: { $t: 'common.settings' } },
  ],
  content: [
    { id: 'long-text', case: 'long-text', props: { to: '/tasks', class: 'underline' }, slot: { $t: 'board.dropToComplete' } },
  ],
} satisfies CatalogEntry
