---
paths:
  - "store/dayRecap.ts"
  - "store/tasks.ts"
  - "composables/useNewDay*.ts"
  - "composables/useTakeOffBoard.ts"
  - "composables/useDayClose*.ts"
  - "utils/recapDay.ts"
  - "lib/dayBegun.ts"
  - "tests/store/{dayRecap,boardNotPlannedOrder,tasks.afterMidnight}.test.ts"
  - "tests/composables/{useNewDay,useDayClose}*.test.ts"
  - "tests/composables/useCommandPalette.dayClose.test.ts"
  - "tests/utils/{recapDay,dayClose}.test.ts"
  - "tests/store/hydrationNoWrite.test.ts"
  - "tests/e2e/{new-day-recap,day-close}.spec.ts"
---
# New day: persisted fields

The general persistence rules (`appStorage`, `PERSISTED_KEYS`, `afterHydrate`) are in `.claude/rules/persistence.md`. What each field means and how it reads old data is in its doc comment (`store/dayRecap.ts`, `afterMidnight` in `store/tasks.ts`, the header of `composables/useNewDay.ts`); this file lists what spans files.

- **The fields:** `day-recap-store` holds `lastNewDay`, `sentBack` (`{ day, ids, waiting?, from? }`), `noticeClosedDay`, `timeOffer` and `planNoteSeen`; `tasks-store` holds `afterMidnight` (`{ taskId, day, seconds, spans }`). No new top-level field: new day state goes into these blobs, so export/import and the app reset carry it.
- **All additive:** older data has none. Read only through `validLastNewDay` / `validSentBack` / `validNoticeClosedDay` / `validTimeOffer` / `validPlanNoteSeen` / `validAfterMidnight`; malformed reads as none, so no start is repeated and no time is removed for it.
- **Nothing at hydration:** no write, no card move. A board without `lastNewDay` gets its baseline from the first day check (today, or the day of `lastShownDay` when that is earlier), never at hydration.
- **Monotonic markers:** `lastNewDay` never moves back. The day close (`useTakeOffBoard`, `dayRecap.markDayClosed(nextDay, ids)`) writes it for the next local day, so it can be one day ahead of the clock: that morning is not due and shows the close's `sentBack` group.
- **Time after midnight:** only the user's "Zeit abziehen" lowers time; it also cuts `afterMidnight.spans` out of `taskStatistics.workSessions`. Nothing is removed silently.
- **Runtime only:** the arrival that shows the "Alle" note (`planArrival` in `lib/dayBegun.ts`) is never stored.
- **Retired fields:** a stored `firstBackDay`, `backNoteClosed` or `board-store.notPlannedFromWaiting` is ignored and dropped on the next persist; never reuse those names.
- Tests: `tests/store/dayRecap.test.ts`, `tests/composables/useNewDay.test.ts`, `tests/store/boardNotPlannedOrder.test.ts`, `tests/store/tasks.afterMidnight.test.ts`.
