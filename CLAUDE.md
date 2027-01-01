# CLAUDE.md

## Commands

```bash
# Development
npm run dev           # Nuxt dev server on port 3000
npm run dev:e2e       # Dev server with Notion stub enabled (E2E_NOTION_STUB=1)
npm run tauri:dev     # Tauri desktop app with hot reload (the user only; agents: skill desktop-verify)
npm run next:install  # build + install Kan-do Next from origin/next (#954, detached; `-- --dry-run`); docs/release.md "Kan-do Next"
npx npm@11.19.0 install <pkg>  # dependency installs (local npm 11.6 drops `@emnapi` lockfile entries CI needs)

# Test
npm run test:e2e                                                      # Playwright E2E against a production build (Notion stub on); in a worktree or beside a dev server: PORT=<free port>
BASE_URL=http://localhost:3000 npm run test:e2e                       # against a running server instead; builds nothing
npm run test:e2e -- tests/e2e/task-detail.spec.ts --reporter=list    # Single E2E test (bare `npx playwright test` needs `-c tests/e2e/playwright.config.ts`)
npm run test:e2e:linux -- tests/e2e/<name>.spec.ts                    # Same in Linux Chromium (CI image, colima)

# Screenshots (German, light, 1280 + 390) from a `shots:server` build
npm run shots -- <seed|/route> --port <p>   # e.g. `local`, `/tasks/seed-open-2 --tab notes`; usage in scripts/shots.mjs

# Quality
npm run lint          # ESLint; `kan-do/no-taskstatus-truthiness`: `TaskStatus.Open` is 0, so compare a status explicitly, never `if (status)`
npm run typecheck     # nuxt typecheck (run before merging)

# Impeccable detector: source scan and rendered scan (contrast, undersized text); one URL: IMPECCABLE_BROWSER=<repo chromium> npx impeccable detect <url> (running dev server)
npm run design:detect   # source; also runs in `npm run verify` and the Stop hook
PORT=<free port> npm run test:e2e -- tests/e2e/design-detect.spec.ts tests/e2e/state-structure.spec.ts   # rendered matrix + ARIA state snapshots (pre-merge gate on UI paths)

# Visual regression baselines (after intentional UI changes); recorded from the production build, never against a dev server
VR_EXACT=1 PORT=<free port> npm run test:e2e -- tests/e2e/visual-regression.spec.ts --update-snapshots   # PORT = a free port, never :3000 beside a dev server
# Then commit the updated PNGs in tests/e2e/snapshots/
```

### Seeded boards for E2E / dev testing

`?seed=<mode>` writes the localStorage state and reloads: `npm run dev`, open `http://localhost:3000/tasks?seed=local` (Local board with test tasks, the default for UI work). All modes (`dayclose`, `notion` needs `npm run dev:e2e`, `newday`, `demo` never an E2E fixture, `mixed`, `clear`), options and E2E helpers: `.claude/rules/e2e.md` "Seed modes".

## Architecture

### State Management

- `composables/useTaskSync.ts` is the single orchestrator: the only place that mutates both store and upstream service (`createTask(draft, source)` makes every new task, #321). `useTaskSync` never switches on a source name (`useIntegrationManager` still has a few Notion-only cases, e.g. the reconnect toast; do not add more); `useTaskSources` resolves a source's `TaskSourceAdapter` (`integrations/sources/`, ADR 015).
- **Task source and identity** (ADR 015): every `Task` has `source` and `externalId`. `id` is the stable app-level identity and never changes; integrations receive `externalId`, never `id`. Read and write `boardConfig.sources` only as `.claude/rules/task-sources.md` says.
- Stores use Pinia **Setup API** (`defineStore('id', () => { ... })`). Always include `acceptHMRUpdate()`.
- Use `Record<string, T>` (not `Map`) — serializes naturally with `pinia-plugin-persistedstate`
- Use `mapHelpers` utilities (`utils/mapHelpers.ts`) for Record operations
- Persistence goes through one adapter, `appStorage`. Never capture a storage in a constant at import time.
- Secrets (desktop): API tokens live in the macOS Keychain, never in persisted state — see `docs/adr/007-secrets-keychain.md` and `lib/secrets.ts` (`SECRET_STATE_PATHS`, `persistOmitFor`)

### Board Invariants

- Four columns in fixed order: **Offen → Jetzt → Wartet → Erledigt** (also the UI status labels E2E asserts)
- **WIP limit**: "Jetzt" accepts at most one task — enforced in `onDragOver` via `event.preventDefault()`
- Offline-first: local cache is authoritative; reconcile on reconnect

### Subsystem rules

Path-scoped rules in `.claude/rules/` load when you read or edit a matching file (globs in each file's `paths:`). Read the matching file before creating a new file in that area.

- `drag-and-drop.md`: dnd-kit invariants, stacks, the origin column (#372), one root node per list item
- `mobile-board.md`, `native-platforms.md`: mobile board swipe; iOS/Android files
- `task-sources.md`: the source layer's cross-file contracts (identity, writes through `useTaskSync`, push loops, page creates)
- `persistence.md`: `appStorage` and `PERSISTED_KEYS`, `afterHydrate` (#273), desktop data safety (ADR 011), export/import, data status payload, `cargo test`
- `new-day.md`: the persisted New day fields (`day-recap-store`, `afterMidnight`; #356, #387)
- `task-timers.md`: Jetzt timers (#352)
- `unit-tests.md`: Vitest conventions (stores, composables, server routes, i18n)
- `e2e.md`: seeding detail, Notion stub, drag simulation, cold-server warm-up, fixtures
- `e2e-gate.md`: tier rules of the pre-merge E2E gate (docs/style-only skip, smoke + mapped specs, `E2E_GATE=full`)
- `ui-patterns.md`: the Pattern check before creating or changing a UI element (#586), record line format
- `ui-catalog.md`: the `/ui` Components engine: catalog entries, the manifest rows of Nuxt UI components, the style fingerprint (#66)
- `desktop.md`: desktop E2E stub, CSP (ADR 012), in-app feedback (ADR 010/014), native feel (`data-selectable`, #370)
- `hooks.md`: Stop, per-edit and cleanup hooks in detail
- `ci.md`: the GitHub workflow (shards, PR E2E switch, pre-push hook)
- `i18n.md`: locale resolution, the live copy editor
- `ai.md`: AI prompts and the Python eval bench in `ai/` (a prompt change needs an eval run, synthetic data only; `docs/ai/README.md`)

### Component Conventions

- `defineOptions({ name: 'ComponentName' })` on every component
- Every component has the header doc block (`@component`, `@kind`, `@category`, `@description`, `@usage`, `@avoid`, `@responsibility`); allowed values and what is derived from it: `.claude/rules/ui-patterns.md` "Doc block"
- Props via `defineProps<Props>()`, emits via `defineEmits<{...}>()`, v-model via `defineModel<T>()`
- Never mutate Pinia state directly in templates; route through store actions
- Gate browser APIs with `if (import.meta.client)`; guard dev logs with `if (import.meta.dev)`
- Mark task text (title, notes, topic, custom values) with `data-private` (masked in feedback screenshots)

### Styling

Rules live in `DESIGN.md` (direction, tokens, named rules, recurring patterns; per-component values and accepted trade-offs live in the component's doc block). Short form: Nuxt UI semantic tokens first, no raw hex or palette classes (ESLint warns), component overrides in `app.config.ts`, Lucide icons (`i-lucide-*`, #1335). The primary palette (`custom-forest`) is frozen — change it only by a decision recorded in DESIGN.md (an agent may make it as an `agent-decided` record, `.claude/issue-workflow.md` "Decisions"). Icons from an uninstalled collection (e.g. `i-ph-*`) are blocked by the desktop CSP; enforced by `tests/config/icons-bundled.test.ts`.

### UI Work

- Before UI work read `PRODUCT.md` (users, principles) and `DESIGN.md` (visual system, patterns) — the design source of truth. Open design debt lives in `docs/design/backlog.md`. The redesign (kd#1) follows `docs/design/redesign-plan.md`: update its status table and change log with any step you finish or change.
- Look up every Nuxt UI component via the Nuxt UI MCP (`get-component-metadata`, `search-components`) or `.nuxt/ui/<component>.ts` — never guess props or slot names.
- **Pattern check** (`.claude/rules/ui-patterns.md`, loads with any UI file): before creating or changing a UI element, find the existing Pattern for its user task (`npm run ui:find -- <user-task words>` over the manifest first, then `/ui`) and decide reuse, align or diverge yourself; leave one `Pattern:` line per decision (PR body, or the final report for ad-hoc work).
- **Design reasons** ("because…", "so that…") from the user, in any channel, or a `diverged from` reason: skill `design-rule` challenges it and proposes a rule. Never write a rule before the user says yes.
- Mockups: the shared FigCraft canvas through the global `/ui-canvas` skill, its kan-do settings in `.claude/ui-canvas.md` (the maintainer's personal tooling; contributors follow CONTRIBUTING.md). A handed-off frame is implemented like any other UI work.
- Process: open direction → `/aw-ui-design` (brief, variants, throwaway prototype or canvas sketch, UX decision) → `/aw-specify` → `/aw-build` (screenshots at desktop + 390px, light only; Impeccable gate). Which Impeccable verb runs where: `.claude/issue-workflow.md` "Design quality".

### Language Policy

- Code, comments, commits, docs: **English**
- UI copy: **German by default, English supported, via i18n keys** — `import { useI18n } from 'vue-i18n'`, `const { t } = useI18n()`, never hardcoded strings in templates (ESLint `no-raw-text`). Outside component setup use `translate()` from `lib/i18n.ts`.
- UI copy goes through the `copy-writer` skill and the term registry `docs/copy/terms.json` (rules: `docs/copy/voice.md`); a designed surface gets its final copy in a copy pass (profile "Copy"). Only the user runs `npm run terms:approve`.
- Locales: `i18n/locales/de.json` + `en.json` (vue-i18n syntax, not ICU); every key in both. Check with `npm run i18n:check`.

## Testing

- **Unit tests** (stores, composables, server routes, i18n in tests): `.claude/rules/unit-tests.md`, loads with any Vitest file (`*.test.ts`, `tests/components/**/*.spec.ts`).
- **E2E**: a Local board through the `tests/e2e/helpers/seed.ts` helpers unless the test is about an integration; rules load with the specs (`.claude/rules/e2e.md`). Stop your own E2E server only by its port's PID (`lsof -ti tcp:<port> -sTCP:LISTEN | xargs kill`).
- **Agent-driven browser testing**: invoke the `playwright-cli` skill (not Playwright MCP tools). Promote to an external script only when `page.mouse` pointer control is needed (e.g. drag-and-drop), or when `playwright-cli` finds no Chrome (use the repo's `playwright` chromium). Seed first (`?seed=local`), then open the task sheet from the board or `goto /tasks/seed-open-1`; a detail URL without the seed step loses the seed.
- Desktop pages and the sandboxed `tauri dev`: skill `desktop-verify` (never touches the production app or steals focus, #623). iOS/Android: `mobile-verify`. Real Notion without user clicks: skill `notion-sandbox`; real Todoist (a separate test account, token only in the Keychain): skill `todoist-sandbox`.

## Hooks

The `Stop` hook (`.claude/hooks/verify.sh`) runs `lint:ci`, `typecheck`, `design:detect`, `vitest run` and, after a design-path change, the rendered Impeccable scan before Claude may finish; a `PostToolUse` hook lints every changed file. Both skip `proto/*` branches. Detail and limits: `.claude/rules/hooks.md`.

A `PreToolUse` Bash hook (`.claude/hooks/guard-commands.sh`) blocks a few commands (list: `.claude/rules/hooks.md`) and names the allowed one in its message. Do not work around it. A worktree-isolated session (background job, isolated subagent) also refuses any Bash call that mixes a VCS command with a `cd`, a `-C`, a `$(…)`, a loop or a heredoc, or that only names the VCS in a text argument: run each VCS command as its own plain call, pass SHAs literally, write scripts with Write.

## Issue Workflow

GitHub issues are the work queue; lanes `needs-design` → `needs-spec` → `ready`, each optional (`on-hold-after-spec` = no Build). Skills (the maintainer's personal tooling, [agent-workflow](https://github.com/juwues/agent-workflow), run with Orca; contributors follow CONTRIBUTING.md instead): `/aw-ui-design`, `/aw-specify`, `/aw-build`, `/aw-coordinate`; user, Claude or sub-agents may invoke them. kan-do facts they need: `.claude/issue-workflow.md` (long sections as partials in `.claude/issue-workflow/`, each read only when its pointer says). Issue edits (body, labels, comments) need no user approval.

After merging a PR yourself, run `.claude/hooks/cleanup-merged.sh` right away (it also runs at session start and removes the worktrees and branches of merged PRs; `--dry-run` previews; what it skips: `.claude/rules/hooks.md`).

The issue body is the single current spec; comments hold the history. `inbox` issues (rule in `~/.claude/CLAUDE.md`) are out of scope until the user relabels or names them.

## CI

`.github/workflows/ci.yml`: a PR runs `quality` only (lint, typecheck, Vitest); a push to `main` and a manual run (`gh workflow run ci.yml`) also run every E2E spec. No merge waits for remote CI (owner decision 2026-11-12); a red `main` run means a merge broke something: fix forward. The local gate stays: `npm run verify` before opening a PR, `npm run build` when the PR touches `nuxt.config.ts`, `package.json`, `app.config.ts` or `server/`, the `E2E-specs: a b c` line in the PR body, and the pre-merge hook's tiered E2E run on `gh pr merge` (`.claude/rules/e2e-gate.md`). `main` deploys to the dev instance `kan-do-dev.julius-wuestefeld.de`, a published release to production (`scripts/web-deploy.mjs`, run by `npm run release`) (ADR 021, #946); no Vercel (#747). Workflow detail: `.claude/rules/ci.md`.

## Cloud sessions

Rules: `.claude/cloud.md`. A plain cloud session gets them printed by a hook. A thread of a claude.ai project runs no repository hook: its first step is `bash .claude/hooks/cloud-setup.sh --thread` (dependencies, browser, `/aw-` skills, `gh` over REST, checks before push).

## Error Handling

Use `useErrorHandler()` — `handleError(message, context)` for every error the user should see; dev-only diagnostics may use `console.error` behind `if (import.meta.dev)`. Context keys (e.g. `notion_setup`) map to German UI copy. An auth or configuration error never opens a setup dialog by itself (#319): it marks the source `broken` and the sync button's popover offers "Verbindung reparieren". Server errors: `createApiError('NOTION_API_ERROR', 502)`.

## Key Reference Docs

- `docs/release.md` + `docs/adr/009-release-pipeline-and-updater.md` + `docs/adr/013-signing-notarization-and-ci-release.md`: releases; `/prepare-release` prepares version and notes; an alpha or beta release the agent publishes itself (`npm run release <v> -- --stage alpha|beta`), a stable one is handed to the user. Agents never touch the updater signing key, the Developer ID certificate or notarization credentials.
- `docs/app-store.md` + `docs/adr/025-mac-app-store-build.md`: the Mac App Store build (`npm run app-store`; Cargo without the default feature `direct`, `isAppStoreApp()`) and the store builds of both apps on GitHub (`docs/adr/027-store-builds-on-github.md`). Agents run only `--dry-run` and `--local`
- `docs/acceptance-criteria.md` — UAC for validation
- `docs/application-purpose.md` — product vision and non-goals
- `docs/adr/` — architectural decisions
