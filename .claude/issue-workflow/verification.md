# Verification (issue-workflow profile partial)

<!-- Full text of the profile section "Verification" (`.claude/issue-workflow.md`); read when: Build step 5, Specify sizing.
     A section named in quotes without a file name ("Risk areas", "Decisions", "Copy") is a section of the profile. -->

The profile section holds the gate command, the E2E command, the gate tier command, the repeat-run command and the fast checks; this file adds the rules by kind of change.

- production build only: the rendered design scan and visual baselines run through `PORT=<port> npm run test:e2e`; hit-area probes and before/after screenshots run on one fresh production build per state (`npm run shots:server -- prod --port <free>`, then `npm run shots`). Never against `nuxt dev`: a worktree dev server keeps stale `app.config.ts`, CSS and composables and ignores reverts.
- a new regression test must fail with the fix reverted. Check once: `git diff HEAD -- <src paths> > <scratchpad>/fix.patch && git apply -R <scratchpad>/fix.patch`, run the test, `git apply <scratchpad>/fix.patch`.
- zsh does not word-split `$VAR`: list paths inline, or pass a list as `${=SPECS}` or an array.
- never commit absolute `/tmp` or scratchpad paths (e.g. a debug `page.screenshot({ path })`)
- a spec that changes existing behaviour: `rg` the old behaviour's wording in doc comments and types too
- E2E file arguments are full paths: a bare word is a substring filter. The pre-merge hook adds the `E2E-specs:` line to its tier.
- build config: a `nuxt.config.ts` change also runs `smoke` and `visual-regression`; a build-tooling spike (a PostCSS or Vite plugin) proves itself with `npm run build`, since a dev-only check misses what the build drops.
- E2E-specs before the PR exists: `git diff --name-only origin/main | jq -Rn '{files:[inputs|{path:.}]}' | node scripts/e2e-gate.mjs` (field `specs`). `wf_pr_body_check` refuses a body whose `E2E-specs:` line misses a spec the gate selects, so list them all.
- once the PR exists, run what the gate tier command's `tier` says (`full` = `PORT=<free> npm run test:e2e` once, report the counts; a baseline-heavy or 100+ file diff lands there); `READY` names the tier.
- a sibling PR merged since the last rebase (`git fetch`, `gh pr view <pr> --json mergeStateStatus`): merge `origin/main`, rerun the touched specs, then rerun the tier command (moved baseline PNGs flip the route from lead to reviewer). Shared specs, seeds, `e2e-gate.json` and `terms.json` conflict.
- terms: an agent never sets a term `decided` (only the user's `npm run terms:approve` writes `terms.lock.json`). New terms stay `proposed`, the PR body lists them as waiting, and the coordinator hands the user the approve command only after the merge (the ids exist on main then).
- DnD spec set (drag changes): the specs of the `drag-and-drop and stacks` rule in `.claude/hooks/e2e-gate.json`. List them with `echo '{"files":[{"path":"composables/useBoardDndKit.ts"}]}' | node scripts/e2e-gate.mjs` (field `specs`), then `npm run test:e2e -- $(printf 'tests/e2e/%s.spec.ts ' <names>)`.
- visual baselines: a change visible on the board (headers, cards, stacks), to a persistent shared element (app bar, task sheet shell) or to a shared UI component (setup flow, dialogs several views use) runs `visual-regression.spec.ts` before the PR; a gate tier that skips it lets the full run fail on stale baselines. Update snapshots only for intended changes. Which region moved: `magick compare -metric AE old.png new.png diff.png`, then `magick diff.png -trim info:` for the box.
- a global CSS change (scroll bars, root layout) runs `visual-regression.spec.ts` once in Specify, with the candidate CSS injected in the default headless mode, before choosing the approach.
- flakes: report a flaky or red run of any check with its first error line, never just "failed once". A pattern sweep over several specs runs `--repeat-each=5` per changed spec. A red-main test is a flake only when `--repeat-each 5` at low load passes at least once; 5/5 red is deterministic.
- flake diagnosis: read the failed test's `error-context.md` first (page snapshot at the failure); the console is in its `trace.zip` (`test-results/<port>/*/`, one folder per run port, #1243; the `*.trace` JSONL holds console events). A race on the first fetch reproduces by delaying the stub route (`page.route` + wait), not by `--repeat-each`. A focus or timing race reproduces under load against one persistent server (`node scripts/e2e-server.mjs` + `BASE_URL`, `--workers=10 --repeat-each=60`).
- motion changes, on a production build: `npm run shots:server -- prod --port <free>`, then `npm run motion:film -- --out <scratchpad dir> --base http://localhost:<port> [--group topic|priority]` (filmstrip per stack, flags jumps, pops and endpoint mismatches; exit 1 on a flag; never in `test:e2e` or the gate). Attach the strips to the PR.
- a motion failure that shows only in the frames (a list height that skews mid-glide) is read with `npm run motion:probe` (per-frame boxes) before a first fix is guessed.
- a motion change runs `tests/e2e/motion-guard.spec.ts` on the production build before READY: the changed flow first with `-g "<test title>"`, the whole file (about 50 slow tests) once, never as the probe. Main CI (Linux) can fail it while macOS passes.
- a motion-guard flow named as the proof of a fix runs on the unfixed code first: the sampler lists a pane's flow-root box and hides its children. If it passes there, the proof is a per-frame probe in the component's own spec.
- motion E2E assertions pause at the first or last frame (`stack-motion.spec.ts`: `__pauseMotion`), never race the 220 ms beat. Real-device feel stays manual: Chrome DevTools Performance with 4x CPU throttling, no Layout/Paint bands per frame.
- performance changes: `npm run perf:audit -- --base http://localhost:<port> [--seed-file <scratchpad file>]` against a served production build, before and after, both tables in the PR (usage in the header of `scripts/perf-audit.mjs`; never in `test:e2e` or the gate). Compare counts (requests, kB, frames, restyled elements): timings move by up to a third on a busy machine.
- spacing or size changes: `grep -rn 'toBe(\|toBeCloseTo(' tests/e2e` for hard-coded pixel boxes
- Rust changes: `.claude/rules/persistence.md` (`cargo test --lib`)

## macOS check from a machine without a Mac (Linux VM)

`uname` says `Linux`: the real app and the visual baselines cannot be proven locally. `.github/workflows/mac-check.yml` does it on a GitHub Mac, started by a label on the PR (its header lists what runs).

- **When:** the diff touches `src-tauri/**` (not `gen/android/**` or `gen/apple/**` alone), or a rule above asks for `visual-regression.spec.ts`. Sprint PRs against `next` leave the baselines to the hardening PR; their Rust changes still get the check. On a Mac the local commands stay the way.
- **Start:** once the PR head is final, `gh pr edit <pr> --add-label mac-check`. A push does not start it again: after a new head remove the label, then set it in a second call.
- **Wait for it:** it replaces a local proof, so `WF_NO_WAIT_CI` does not apply. Run `gh run watch <run id> --exit-status` in the background (about 15 min). Logs and screenshot: `gh run download <run id> -n mac-app`; failed shots: `-n mac-visual-diffs` (kept 7 days, gone after a rerun: download first).
- **Baselines:** never record or commit one from Linux (that includes `wf_regen`). For an intended visual change set `mac-baselines`, download the artifact `mac-baselines`, look at every PNG against the old one, commit only those the change explains, then set `mac-check` on the new head.
- **"not acquired by Runner":** GitHub had no free Mac, nothing was tested. Set the label anew once; if it happens again, report that job as not run. Never report it as passed or as a code failure.
- **PR body:** `macOS check: <run URL>, head <sha>: <result per job>`, plus a short `Manual on the Mac:` list of what the check does not operate and the change touches (menu bar, global shortcuts, notifications, permission dialogs, Keychain, updater, signing). It proves nothing about iOS or Android (skill `mobile-verify`).
