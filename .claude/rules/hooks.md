---
paths:
  - ".claude/hooks/**"
  - ".claude/settings.json"
  - ".githooks/**"
---
# Hooks: how they work and what they skip

The short form is in root `CLAUDE.md` "Hooks"; each hook's header says what it runs and skips.

## Stop and per-edit hooks

`verify.sh` (Stop, header): `lint:ci`, `typecheck` and `design:detect` (in that order: typecheck rewrites `.nuxt/eslint.config.mjs`) beside `vitest run` (the ledger row's fifth column holds each step's seconds), then the rendered Impeccable scan after a design-path change; at most 3 consecutive blocks; it skips a tree whose last run passed (fingerprint) and a checkout the turn left unchanged (`turn-start.sh` snapshots at each prompt). `eslint-file.sh` (PostToolUse, `Edit|Write|Bash`) lints and token-checks each edited file; files a Bash command changed are found by `edit-root.sh` (none after `git checkout|pull|stash…` or beyond 40 files: then only Stop sees them). Every hook works in the edited file's own checkout (`edit-root.sh`) and skips `proto/*` branches. `HOOK_TIMEOUT` equals the `timeout` in `.claude/settings.json` (a test checks).

Sprint tier (only `next`): on a branch that `scripts/sprint-base.mjs` reads as based on `next`, `verify.sh` and `.githooks/pre-push` run `lint:ci`, `typecheck`, `design:detect`, `vitest run --changed origin/next` and `vitest run tests/config tests/scripts/e2e-gate.test.ts` (`--changed` misses the ratchet and config tests); the Stop hook also runs the rendered scan on the branch's own change (`scripts/design-scan.mjs` diffs against `origin/next` there); every other branch runs the full set (`tests/scripts/verify-hook.test.ts`, `tests/config/pre-push-hook.test.ts`, `tests/scripts/design-scan.test.ts`). Facts and the hardening checklist: `.claude/issue-workflow/sprint.md`.

## Cleanup after a merge

`cleanup-merged.sh` (SessionStart; its header lists the safety rules): removes worktrees and branches of merged PRs (into `main` or the sprint branch `next`; `next` itself stays while origin has it with commits `main` lacks) and the `proto/*` branches of closed issues; `--dry-run` previews.

## Guard hook

`guard-commands.sh` (PreToolUse, Bash): the blocked commands and their allowed alternatives are listed in its header, and its message names the allowed command. Do not work around it. It also gates `npm run android:release` like the desktop release: a dry run, or exactly one literal alpha/beta version (`tests/scripts/guard-commands-hook.test.ts`).
