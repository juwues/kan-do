# Sprint (issue-workflow profile partial)

<!-- Full text of the profile section "Sprint" (`.claude/issue-workflow.md`); read when: a sprint build, merge or hardening
     (agent-workflow `reference/sprint.md`). Epic #957; checks #955, hardening #956. The scope of the lighter checks is the
     user's decision of 2026-12-01 and limited to `next`. -->

## Integration branch

`next`: created from `main` at each sprint start by the coordinator (ref commands only), deleted on origin by the
hardening merge: GitHub deletes a merged PR's head (`delete_branch_on_merge`), so the hardening PR's head is `next` itself
(an agent's `git push origin --delete next` is refused by auto mode). It never deploys: CI pushes run on `main` only (`.github/workflows/ci.yml`), releases on tags, and Workers
Builds builds only `production` and `proto/*` (`scripts/workers-preview.mjs` `branchKind`; the dev instance has
non-production builds off, ADR 021). `tests/config/sprint-profile.test.ts` keeps these facts and the name in step.

## Light checks

How the hooks tell a sprint branch: `scripts/sprint-base.mjs` (header) prints `next` while `origin/next` exists with commits `origin/main` lacks, for a branch
whose `branch.<b>.gh-merge-base` is `next` or that holds a commit only `origin/next` has; anything else, and `next` itself,
is `main`. A sprint build may set `git config branch.<b>.gh-merge-base next` right after `git reset --keep origin/next` (then
`gh pr create` defaults to `next` too); the first builds of a sprint, while `next` still equals `main`, get the full checks
either way. The worktree comes with `node_modules` installed from `main`: after the reset run `npx npm@11.19.0 ci` when `package-lock.json` differs from `origin/main` (a stale `@nuxt/ui` failed `tests/config` at pre-push, twice in one run, 10 min).

| Check | Sprint branch / PR into `next` | Everything else |
|---|---|---|
| Stop hook | `lint:ci`, `typecheck`, `design:detect`, `vitest run --changed origin/next`, `vitest run tests/config tests/scripts/e2e-gate.test.ts` (the second guards the gate map: a new source file without a rule in `e2e-gate.json` went red in CI, #1024; #973: `--changed` misses the ratchet and config tests, PR #964 went red in CI), the rendered Impeccable scan on the branch's own change (`scripts/design-scan.mjs` against `origin/next`) | the full set |
| pre-push hook | the same without the rendered scan | `npm run verify` |
| design gate | a UI change: the profile's "Design quality" gate (`/impeccable critique`) on the sprint build's own change, findings under `## Design review` in the PR body (`wf_pr_body_check` asks for it, #973: #968 surfaced only in hardening) | unchanged |
| pre-merge E2E gate | tier `sprint` (#1159): the targeted selection against `next` (smoke set + the `map` specs of every touched file + label/testid matches + touched specs + the `E2E-specs:` line), without the `design` and `visual` specs a map rule names (`design-detect`, `state-structure`, `visual-regression`: deferred or run in the build; `ui-catalog` and the other `/ui` specs stay) and the doc-block specs; a style-only PR only its touched and named specs; docs-only skip and `E2E_GATE=full` as always | unchanged |
| PR body (`wf_pr_body_check`) | a line-leading `Sprint: next`: `E2E-specs:` against `origin/next`, `Pattern:` lines and `## Design review` (UI) required | unchanged |
| GitHub CI | the PR's `quality` job (`gh pr checks` before the sprint merge) | unchanged |

Tests a sprint build writes: logic with a branch, and the profile's "Risk areas"; the rest of the cases go under the PR's
`## Deferred to hardening`.
The sprint tier selects what a PR into `main` selects (minus the deferred specs), so a spec that went red on `next` unseen (24 min in one run, #1130/#1146) is now a gap in the `map`, not a tier choice: add the rule. What the map cannot know stays the build's job: a control that changes kind or is removed gets an `rg` of its old role and label over `tests/e2e` (name or update every spec that pins it). A style-only sprint PR still skips the geometry specs; hardening runs them. The "light" checks are the other rows: the E2E gate runs 30 to 100 specs for a broad UI PR (about 4 minutes).

## Deferred to hardening

Visual baselines, ARIA state snapshots, screenshots at 390px and other viewports, the copy pass, the code review, the
remaining test cases, migrations of persisted shapes. Not deferred: a baseline the sprint gate selects anyway (the touched spec file, a failing style judge) is re-recorded in the build. (The rendered scan and the design gate run in the sprint build since
#973; hardening runs one final scan over the merged `next`.)

## Test build

`npm run next:install` from the main checkout (`run_in_background`, `timeout: 7200000`): builds `origin/next` in its own
cached worktree and installs Kan-do Next; detached, a macOS notification says "Next build N ready" or names the first
error. Done when its build log (under `~/Library/Caches/kan-do-next`) has a line starting `report: ` or the notification says `Next build failed`; a loose `ready|error` grep matches mid-build. A cold build (no Cargo cache) takes the longest; `docs/release.md` "Kan-do Next".

## Hardening checklist

One run per sprint, normally without the user, ending in one PR `next` → `main` (agent-workflow "Hardening" is the loop;
these are kan-do's steps, in order):

1. **Where**: on `next` itself (`spec.sh harden --branch next`), never on a branch off `next`: the merge deletes only the
   PR's head, and a branch off it left `next` on origin for the user to delete (#1126). A `next` left over that way is
   harmless (`scripts/sprint-base.mjs` and `cleanup-merged.sh` treat it as no sprint) and the next sprint start
   fast-forwards it.
2. **Revert, then update**: revert the squash commits of the issues the user dropped (tracker rows `dropped`, their PRs
   in `gh pr list --base next --state merged`), then `git merge origin/main`.
3. **Deferred items**: collect every merged sprint PR's `## Deferred to hardening`
   (`gh pr list --base next --state merged --json number,body`) and work each one off.
4. **Full verification** (`.claude/issue-workflow/verification.md`): tests for all cases of each accepted issue,
   regression tests, `npx vitest run tests/config`, `npm run verify`.
5. **UI**: screenshots desktop + 390px (profile "Screenshots"), `visual-regression` baselines on the production build,
   ARIA state snapshots (`tests/e2e/state-structure.spec.ts`), a hardening edit that drops a selector qualifier (an `html[data-…]` prefix) or reorders CSS gets one computed-style probe per affected rule before and after, never re-recorded baselines (a scoped `[data-v-…]` rule outweighs a class-only selector that lost its prefix, 15 min, #1088), one final rendered Impeccable scan over the merged `next`
   (`tests/e2e/design-detect.spec.ts`; the sprint builds scanned their own changes) and the design gate of the profile's
   "Design quality" on the whole sprint.
6. **Copy**: the `copy-writer` pass over every new or changed key; new terms stay `proposed`.
7. **Persisted shapes**: find every change (`git diff origin/main...HEAD -- store/ composables/ lib/dataStorage.ts
   'utils/dataFile/**' src-tauri/` and `PERSISTED_KEYS`) and give each a migration or a backward-compatible read for the
   real app, covered by a test that loads the old shape (`.claude/rules/persistence.md`). Kan-do Next's data was
   disposable; the real app's is not.
8. **Review and gate**: the review route of a lead; the `E2E-specs:` line names every spec the gate selects for the whole
   `next` → `main` diff (`gh pr view <pr> --json files,body,baseRefName,headRefOid | node scripts/e2e-gate.mjs`; the base
   is `main`, so the full tiers apply). **One final gate run** (#973; the pilot ran a full run and then the merge gate on
   the same head, 12-15 min each): no intermediate full E2E run; once the head is final (review fixes pushed), run the
   merge hook itself from the PR head's worktree, which runs the full suite and stamps the head without merging:
   `printf '{"tool_input":{"command":"E2E_GATE=full gh pr merge <pr>"}}' | bash .claude/hooks/e2e-before-merge.sh`
   (`run_in_background`, `timeout: 7200000`; exit 0 = passed and stamped, 2 = blocked, its message says why). The
   coordinator's merge of the same head finds the `<sha>.full` stamp and runs nothing; any later commit needs a new run.
   A sprint that touched a Nuxt UI theme slot, a listbox or an `overflow` rule also runs `motion-guard` as a flake proof first (`--repeat-each=10 --retries=0`, profile "Verification"): a jump that shows in half the runs passes the gate's single run and reached `main` CI red (#1161, 16 of 30 runs failed).
9. **Hardening rule**: fix only what changes no visible behaviour. A changed flow, text, state or look is one decision
   request on the sprint tracker, never a silent fix.
