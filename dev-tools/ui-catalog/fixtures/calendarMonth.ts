import { CalendarDate } from '@internationalized/date'
import type { CatalogFixture } from '../useCatalog'
import { FIXTURE_NOW } from '../fixtureData'

/**
 * UCalendar: the month of `FIXTURE_NOW` (November 2026, a month in the past, so the calendar never marks the real today and the
 * sample, and its style fingerprint, stays the same over time) with the day three days later selected.
 */
export const CALENDAR_MONTH = new CalendarDate(FIXTURE_NOW.getFullYear(), FIXTURE_NOW.getMonth() + 1, FIXTURE_NOW.getDate())

const fixture: CatalogFixture = () => ({ modelValue: CALENDAR_MONTH.add({ days: 3 }), placeholder: CALENDAR_MONTH })
export default fixture
