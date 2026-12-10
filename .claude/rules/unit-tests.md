---
paths:
  - "tests/**/*.test.ts"
  - "tests/components/**/*.spec.ts"
  - "worker/**/*.test.ts"
  - "tests/setup/**"
  - "tests/helpers/**"
  - "server/api/__tests__/**"
---
# Unit and component tests (Vitest)

Moved from root `CLAUDE.md` "Testing" (#901). E2E rules: `.claude/rules/e2e.md`.

- **Stores**: `setActivePinia(createPinia())` per test; reset after
- **i18n in tests**: `tests/setup/i18n.ts` installs i18n globally (locale `de` before each test, so German literals are fine); use `setTestLocale('en')` from `tests/helpers/i18n.ts` for English. E2E pins `locale: 'de-DE'`.
- **Composables**: mock deps via `vi.doMock` before importing the module
- **Environment**: the default is jsdom, created once per file; a file that needs no DOM starts with `// @vitest-environment node` (#1127: jsdom set-up was half of the run's time)
- **Server routes**: `supertest` + `h3` (see `server/api/__tests__/`)
- **Record/Map state**: use `.get()`, `.has()`, `.size` — never bracket access
- **A plain failed write in a source test**: use a 400 or 403 error. A 502 or status 0 is an unknown outcome (`createOutcomeUnknown`): it makes the task a doubt and the retry stays quiet, so the test passes for the wrong reason.
- **Click tests under fake timers**: `vi.useFakeTimers()` fakes `performance.now`, and Vue's event invoker then drops the click as older than its listener: fake only what the test needs (`toFake: ['setTimeout', 'clearTimeout']`).
