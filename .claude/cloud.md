# Cloud sessions

Rules for Claude Code on the web (`CLAUDE_CODE_REMOTE=true`). A SessionStart hook prints them in a plain cloud session. **A thread of a claude.ai project runs none of this repository's hooks** and loads no `.mcp.json`: there, run `bash .claude/hooks/cloud-setup.sh --thread` first (once per thread, about 1 min; it prints this file).

`cloud-setup.sh` installs Node 24, the dependencies, a browser for Playwright, `playwright-cli`, and agent-workflow under `~/.claude` (`/aw-…`). No superpowers (owner decision 2026-12-29).

## GitHub

- The proxy rejects GraphQL. `gh issue`, `gh pr`, `gh label` and `gh repo view` work through `scripts/cloud/gh-rest.mjs`; an option or field it does not know fails with a message: use `gh api repos/{owner}/{repo}/...` then.
- Not available: `--attach` (post screenshots in the thread, the Look's at the first good render) and `gh api graphql`, so `issue-status.sh` cannot set an issue's status: say so in the report.
- Merge only with `gh pr merge <n> --merge` (it runs the E2E gate, then merges; up to 40 min, so in the background). The built-in GitHub tools, a plain `gh api -X PUT .../merge` in a thread and GitHub's merge button skip the gate.

## Checks in a project thread

- Stop hook: replaced by `.githooks/pre-push`, which runs `npm run verify` (about 5 min: push in the background). Never `--no-verify`.
- Per-edit lint: run `npx eslint <file>` yourself.
- `guard-commands.sh` does not run: keep to its list (`.claude/rules/hooks.md` "Guard hook", the script's header).
- Path-scoped rules may not load by themselves: read the matching `.claude/rules/*.md` before editing (list: CLAUDE.md "Subsystem rules").

## Friction ledger in a project thread

Log with `ledger.sh add` as usual: `--thread` points it at `/mnt/project-files/agent-ledgers`, one file per thread. Do not run `ledger.sh due`, `close` or `/aw-retro` at the end: the scheduled weekly retro does it for all threads (`.claude/issue-workflow/retro.md`). Only when the user asks for a retro, run it, on your own ledger (`ledger.sh path`).

## Differences from local

- `/aw-coordinate` runs in subagent mode (no Orca), one session, 4 cores: at most 2 workers.
- Impeccable: `npm run design:detect` and the rendered scan work. `/impeccable critique` (the gate of a UI PR) needs the plugin on the claude.ai account; without it, write that into `## Design review`.
- Nuxt UI: without the MCP server, read `.nuxt/ui/<component>.ts`.
- Mac app and visual baselines: the PR label `mac-check` runs them on a GitHub Mac (`.github/workflows/mac-check.yml`). `store-check` builds the store versions of the Mac and iOS app, unsigned (`app-store.yml`).
- CI artifacts and logs come from `*.blob.core.windows.net`; while the environment does not allow it, the E2E gate selects without the coverage record.
- Local only: Tauri (`tauri:*`), iOS/Android (`mobile-verify`), `notion-sandbox` and `todoist-sandbox` (tokens in the Keychain), Orca, the FigCraft canvas, stable releases.
