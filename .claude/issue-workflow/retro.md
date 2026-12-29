# Retro (issue-workflow profile partial)

<!-- Full text of the profile section "Retro" (`.claude/issue-workflow.md`); read when: Retro.
     A section named in quotes without a file name ("Risk areas", "Decisions", "Copy") is a section of the profile. -->

- running log: `.claude/retro-log.md` (watch list); `.claude/retro-size.md` (context sizes) and `.claude/retro-archive.md` (pruned rows, grep only) beside it
- context files: `~/.claude/CLAUDE.md`, `CLAUDE.md`, `.claude/issue-workflow.md` and its partials `.claude/issue-workflow/*.md`, `.claude/rules/*.md` (path-scoped, on demand), `~/.claude/agent-workflow/skills/*/SKILL.md`, `~/.claude/agent-workflow/reference/issue-rules.md`, `decisions.md` and `stage-sections.md` (every stage loads them; the README is not loaded); caps and history check: `retro-check.sh caps` and `residue` over all of them
- metric sources: `<git common dir>/agent-ledgers/checks.tsv`, one row per run of the Stop hook (`verify.sh`) and the pre-merge E2E gate: date, hook, branch or PR head, tier, spec count (a `verify` row: each step's seconds, e.g. `lint=33,typecheck=64,design-detect=1,unit-tests=80,scan=0`), seconds, result (`pass`, `fail`, `timeout` = the E2E run exceeded its budget and the merge was blocked, `busy` = another gate run held the lock), flaky specs. Compare a PR's tier and spec count with its diff; a stamped (cached) gate pass writes no row
- escape: a full release run (`npm run release`) that fails on a spec no PR gate ran since the last release (compare `checks.tsv` with the failing spec) is an `escaped` row: add the missing mapping to `.claude/hooks/e2e-gate.json` (the area whose file changed) and name the PR that should have run it; a spec that names a changed i18n value or `data-testid` is selected by text, so a miss there means the spec asserts neither (a count, a visual state): map it
- edits land: skill method → the agent-workflow checkout (`~/.claude/agent-workflow`, via its PR flow); kan-do facts → the section's partial `.claude/issue-workflow/<slug>.md` when it has one, else the profile, a path-scoped rule or CLAUDE.md, committed to `main` as `docs(workflow): ...` from a temporary worktree on `origin/main` when the main checkout is not on `main`

## Weekly retro in the cloud

A scheduled task of the claude.ai project starts it in a fresh thread; the Mac keeps its own ledgers and cadence. Threads only collect (`.claude/cloud.md`). Little evidence is the normal case, and then nothing changes (owner decision 2026-12-29).

1. `bash .claude/hooks/cloud-setup.sh --thread`, then `L=~/.claude/skills/aw-retro/ledger.sh`. `bash $L dir` must print `/mnt/project-files/agent-ledgers`; if not, stop and report it.
2. Take the ledgers unchanged for a day: `find /mnt/project-files/agent-ledgers/ -maxdepth 2 -name '*.md' -not -path '*/processed/*' -mmin +1440`. Younger ones may belong to a running thread and wait a week. None: stop. `bash $L due <files>` without a `retro due:` line: stop. A `deep retro due` line alone is no reason to go on.
3. Read the entries and the matching rows of the watch list. Go on only if something is clear: an instruction that is wrong, a defect that escaped a check, or a cause seen in at least two threads or already on the watch list. Otherwise stop: no PR, no watch row, no `close`. The ledgers stay and count again next week.
4. `bash $L deep-start`, then `/aw-retro deep <files>` under its rules (inline, the thread is the fresh context). Each change names the entries behind it; a single sighting without a clear fix stays a watch row. Skip the convergence pass when `retro-check.sh caps` names no file over its cap.
5. Changes go up as a PR per repo and wait for the user; never merge or push to `main` here. A finding for agent-workflow goes into the report when that repository cannot be attached. `close` the files only when their entries are in the PR, then `deep-done`.
6. Report in German, in a few lines: what changed and why, with the PR link, or that there was too little evidence (entries, minutes) and nothing was changed.
