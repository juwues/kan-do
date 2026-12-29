#!/usr/bin/env bash
# Prepares a cloud session (Claude Code on the web): dependencies, Node 24, the browser, the workflow skills and a REST `gh`.
# Every step is idempotent and skipped when done. Local sessions exit at once. Three callers:
#   (no argument)   SessionStart hook of a cloud session outside a project; prints the cloud rules into the session.
#   --thread        run by Claude as the first step in a thread of a claude.ai project: no repository hook runs there
#                   (https://code.claude.com/docs/en/claude-projects.md), so it also turns on `.githooks/pre-push`, which
#                   stands in for the Stop hook.
#   --environment   the setup script of the cloud environment, before Claude starts; its result is cached for new sessions.
#                   CLAUDE_CODE_REMOTE is not set there yet. Never fails: a failing setup script stops the session.
mode=${1:-}
[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || { [ "$mode" = --environment ] && [ "$(uname)" = Linux ] && [ "$(id -u)" = 0 ]; } || exit 0
cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 0
root=$PWD
# SessionStart stdout becomes session context: the cloud rules live there instead of in the always-loaded CLAUDE.md.
[ "$mode" = --environment ] || cat .claude/cloud.md 2>/dev/null
log() { echo "cloud-setup: $*" >&2; }
bin="$HOME/.local/bin" # in front of the preinstalled Node 22 and gh on a session's PATH
mkdir -p "$bin"

# Node 24 (package.json "engines"); the image defaults to 22 and ships 24 beside it.
if [ -x /opt/node24/bin/node ]; then
  for tool in node npm npx corepack; do ln -sfn "/opt/node24/bin/$tool" "$bin/$tool"; done
else
  log "no /opt/node24: running on $(node -v), package.json asks for 24"
fi
export PATH="$bin:$PATH"

# `gh issue`, `gh pr`, `gh label` and `gh repo view` over REST: the proxy refuses GraphQL (scripts/cloud/gh-rest.mjs).
ln -sfn "$root/scripts/cloud/gh-rest.mjs" "$bin/gh"

# npm ci is keyed on the lockfile hash, so a resumed session with unchanged dependencies skips it.
hash=$(sha256sum package-lock.json 2>/dev/null | cut -c1-16)
stamp="node_modules/.cloud-setup-${hash:-none}"
if [ ! -f "$stamp" ]; then
  # Pinned npm, as for every install in this repo (CLAUDE.md "Commands"); a plain `npm ci` failed in a cloud session.
  if npx --yes npm@11.19.0 ci --no-audit --no-fund --loglevel=error >&2; then
    npx nuxt prepare >/dev/null 2>&1 || log "nuxt prepare failed (lint/typecheck need .nuxt)"
    touch "$stamp"
  else
    log "npm ci failed; Claude: run \`npx npm@11.19.0 ci\`, then this script again"
  fi
fi

# The browser: the image ships a Chromium, usually of another revision than the repo's Playwright looks for. Link the
# expected folder names to it (the E2E smoke set passes on it); without a shipped one, download the matching revision.
link_browsers() {
  local dir=${PLAYWRIGHT_BROWSERS_PATH:-/opt/pw-browsers} name revision folder shipped
  [ -f node_modules/playwright-core/browsers.json ] || return 1
  while read -r name revision; do
    folder="$dir/${name//-/_}"
    [ -e "$folder-$revision" ] && continue
    shipped=$(find "$dir" -maxdepth 1 -type d -name "${name//-/_}-[0-9]*" 2>/dev/null | sort -V | tail -1)
    [ -n "$shipped" ] && ln -sfn "$shipped" "$folder-$revision" || return 1
  done < <(jq -r '.browsers[] | select(.name | IN("chromium", "chromium-headless-shell", "ffmpeg")) | "\(.name) \(.revision)"' node_modules/playwright-core/browsers.json)
}
link_browsers || node_modules/.bin/playwright install chromium >/dev/null 2>&1 ||
  log "no Chromium for Playwright: E2E and screenshots will not run (.claude/cloud.md)"

# playwright-cli and its skill (gitignored, installed per machine; version pinned to the local install).
if ! command -v playwright-cli >/dev/null 2>&1; then
  npm install -g --prefix "$HOME/.local" @playwright/cli@0.1.13 >/dev/null 2>&1 || log "playwright-cli install failed"
fi
[ -d .claude/skills/playwright-cli ] || playwright-cli install --skills >/dev/null 2>&1 || log "playwright-cli skill install failed"

# The maintainer's workflow skills and global rules (https://github.com/juwues/agent-workflow), where they live locally.
# `.claude/skills/aw-*` start them in sessions that do not read ~/.claude/skills.
workflow="$HOME/.claude/agent-workflow-checkout"
if [ -d "$workflow/.git" ]; then
  git -C "$workflow" pull --ff-only -q 2>/dev/null || log "agent-workflow not updated; using the cached copy"
else
  git clone -q --depth 1 https://github.com/juwues/agent-workflow "$workflow" 2>/dev/null || log "agent-workflow clone failed: no /aw- skills"
fi
[ ! -f "$workflow/install.sh" ] || bash "$workflow/install.sh" --yes --global-rules >/dev/null 2>&1 || log "agent-workflow install failed"

if [ "$mode" = --thread ]; then
  git config core.hooksPath .githooks
  # Every thread has its own clone: the friction ledgers go to the project's shared folder, where the weekly retro reads
  # them (.claude/issue-workflow/retro.md "Weekly retro in the cloud").
  if [ -d /mnt/project-files/ ]; then git config agent-workflow.ledgerDir /mnt/project-files/agent-ledgers
  else log "no /mnt/project-files: friction notes stay in this clone and the weekly retro will not see them"; fi
fi
exit 0
