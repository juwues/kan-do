import type { CatalogEntry } from '../types'

/**
 * A fixed month: the month of `FIXTURE_NOW` (November 2026, in the past) with a selected day (fixture `calendarMonth`), so the calendar never marks the real
 * today (no fixed sixth week: the days of the next month shown are its 1st to 6th at most) and its style fingerprint does not drift with the date. DatePickerField (the one place it is used) shows it in its popover.
 */
export default {
  component: 'UCalendar',
  source: 'nuxt-ui',
  kind: 'compound',
  category: 'input',
  description: 'A month calendar to pick a date or a range.',
  usage: [
    '- `<UCalendar v-model="date" />`',
    '- Only inside DatePickerField\'s popover (a single date or a range, `md`)',
    '- Dates are `@internationalized/date` values, never strings',
  ].join('\n'),
  avoid: [
    '- Not a standalone page element: a new date field is a DatePickerField',
    '- Not for a date typed as text (UInput)',
  ].join('\n'),
  alternatives: ['DatePickerField'],
  theme: 'calendar',
  variants: [
    { id: 'month', label: 'a fixed month with a selected day', fixture: 'calendarMonth', props: { size: 'md', fixedWeeks: false } },
  ],
  states: [],
} satisfies CatalogEntry
