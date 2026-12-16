---
paths:
  - "scripts/e2e-gate.mjs"
  - "scripts/e2e-gate-reporter.mjs"
  - ".claude/hooks/e2e-*"
  - "scripts/e2e-server.mjs"
  - "scripts/e2e-run.mjs"
  - "scripts/ci-e2e-plan.mjs"
  - "scripts/e2e-coverage.mjs"
  - "tests/e2e/helpers/test.ts"
---

# Pre-merge E2E gate

The tiers (docs-only skip, style-only, doc-block-only `.vue`, smoke + mapped specs, sprint, `E2E_GATE=full` as the only whole-suite switch) are in the header of `scripts/e2e-gate.mjs` and the `$comment` of `.claude/hooks/e2e-gate.json`; repo scoping, the machine-wide lock and the resume of a failed run are in `.claude/hooks/e2e-before-merge.sh` and its tests (`tests/scripts/e2e-before-merge-hook.*.test.ts`). `tests/scripts/e2e-gate.test.ts` holds the map coverage, the risk flags and the card geometry rule; `tests/scripts/ci-e2e-plan.test.ts` holds the output shape (`tier`, `specs`) CI reuses (`scripts/ci-e2e-plan.mjs`).

- Inert files (#1316): `inert.paths` in `.claude/hooks/e2e-gate.json` names files no spec, runner or workflow reaches (the native-mobile tooling scripts: `scripts/ios-*`, `android-*`, `touch*`, `devices-deploy*`). A diff made only of them, docs, unit tests and the AI bench is tier `skip`; one other file keeps the smoke floor. A new path goes there only when `tests/scripts/e2e-gate.test.ts` still finds no `tests/e2e/` file naming it; the proof for these files is the native proof and the device check, not the gate.
- Coverage record (#1241): every push to `main` records which source lines each spec executes (artifact `e2e-coverage`, `scripts/e2e-coverage.mjs` header); the gate adds the specs that ran a changed line to the map's selection, never fewer. Specs import `test` from `./helpers/test` (ESLint), whose fixture records under `E2E_COVERAGE=1`. Unit tests run with `E2E_COVERAGE_RECORD=off` (`tests/setup/e2e-coverage-env.ts`).
- A new `map` rule is `risk: true` when its area is in the profile's "Risk areas" (a marker; the test checks it).
- A new spec that visits `/ui` goes into `docBlock.specs`, so a doc-block-only change runs it.
- A rule whose specs measure geometry that a stylesheet alone can move (card width, gaps) gets `style: true`, so the style-only tier runs it too.
- Sprint tier (#1159, #1264): the specs it defers (`design`, `visual`) are added by no `map` rule and no label/testid match, so a changed testid or label never starts the screenshot run on `next`; only a touched or named spec, a changed baseline's owner or an importer of a changed helper does. The PR into `main` (and the `next` -> `main` hardening PR) keeps the text match.
- A spec that reaches `next` red was not selected: fix the `map`, never add a sprint-only list.
- Budget and workers (#1283): the macOS run has 2400 s (`E2E_GATE_BUDGET_SECONDS`), the hook 3600 s (`HOOK_TIMEOUT` = the `timeout` in `.claude/settings.json`, = the default slot wait of `e2e-run.mjs`/`e2e-linux.mjs`); lock wait + load settle + both budgets + margin must stay under it (a test sums them). The `--workers=2` of a loaded machine is decided when the run starts (`run-args` after the lock wait, waiting up to `RUN_SETTLE` for a still-falling load), not with the tier: the load during the wait is the other runs the gate waits for. The hook prints the choice before the run (`running N spec files, workers: …`).
- `GATE BUSY` (another merge holds the lock, or other `npm run test:e2e` runs did not end within the lock wait) failed nothing: retry the merge when that run ends.
- Machine slot (#1240): `npm run test:e2e` (`scripts/e2e-run.mjs`) registers in `<git common dir>/kando-e2e-runs/` before it looks at the gate lock and waits while it is held; the hook takes its lock, then waits for registered runs to drain. Keep that order on both sides (register-then-check, lock-then-check), or a run and a gate run can overlap.
- Linux phase (#1242): after the macOS run passes, the selected specs on `linux.specs` run again in Linux Chromium (`npm run test:e2e:linux`, own budget `E2E_GATE_LINUX_BUDGET_SECONDS`, default 600); a failure or timeout blocks and keeps the macOS pass (`<sha>.<key>.macos`), so the retry runs only Linux. The runner uses its own colima profile `kando-e2e` (2 CPUs, 4 GiB, no containers of the owner; `E2E_LINUX_PROFILE=default` = the owner's VM, #1281): the gate lets it start that VM, pull the image once (first run and after a Playwright bump, inside the Linux budget) and stop the VM again; the owner's default VM and docker context are never touched. Without colima, or when the VM or the pull fails, it skips the phase with a notice (`e2e-linux … skipped` in checks.tsv). A PR branch whose runner predates this (no `--docker-host`) keeps `--no-start --no-pull`.
- `visual-regression.spec.ts` is skipped in CI (macOS baselines): a green CI run says nothing about it. A UI PR that moves visible pixels runs it on its own and commits the regenerated PNGs.
