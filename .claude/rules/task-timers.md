---
paths:
  - "composables/useTaskTimerDriver.ts"
  - "lib/taskTimers.ts"
  - "store/tasks.ts"
  - "app.vue"
  - "composables/useWorkSessionTracking.ts"
  - "lib/liveTime.ts"
  - "tests/e2e/timer-lifecycle.spec.ts"
---
# Task timer rules (#352)

The mechanisms are at the code: the header of `composables/useTaskTimerDriver.ts` (driver, checkpoints, midnight), `lib/taskTimers.ts`, `lib/liveTime.ts`, the doc comments of `addTrackedSeconds`, `beginAfterMidnight`, `takeAfterMidnight`, `takeOffSeconds`, `withResumeEntry`, `cutWorkSessions`, and the header of `composables/useNowWindowSync.ts` (pause and resume, #383, #405). Held by a mechanism: `clearInterval(task.timerId)` is an ESLint error (stop through `stopTaskTimer(id)`); `tests/config/rule-contracts.test.ts` allows only the driver to arm a timer and start the after-midnight note, only `useWorkSessionTracking` to write work sessions (#600), and only `useNowWindowSync` to call the pause and resume moves.

- **Exact time:** code that needs the exact total of a task that may be in Jetzt reads `exactTimeSpent(task)` (driver; no write) or runs after a stop; the store alone lags by up to 10 s (#286), and `liveTimeSpent` (the display) by up to a tick, which in a throttled page is a minute or more (#1053).
- **Wall-clock time (#1053):** a timer counts the time that passed since its last tick (`advance` in the driver), never one second per tick: a background page is throttled and a sleeping Mac fires no tick. Every write first adds the time since the last tick.
- **Midnight (#356, D2):** a counted stretch across midnight is split at the midnight that starts the current day; only the day check turns the note into a question, and only the user's "Zeit abziehen" lowers the time (nothing is removed silently).
