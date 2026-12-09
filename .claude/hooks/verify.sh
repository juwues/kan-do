#!/usr/bin/env bash
# Stop hook: block Claude from finishing while lint / typecheck / design scans / unit tests fail.
# Exit 2 feeds stderr back to Claude so it keeps working; exit 0 lets it stop.
# Mirrors `npm run verify` (plus the rendered design scan); E2E runs in the pre-merge hook. Lint, typecheck and
# design:detect (one after another) run beside the unit tests, the rendered scan after them (#1127); the ledger row lists
# each step's seconds.
# Sprint tier (#955, the user's decision of 2026-12-01, limited to `next`): a branch that targets the sprint integration
# branch `next` (`scripts/sprint-base.mjs`) runs lint, typecheck, design:detect, the unit tests of code changed against
# `origin/next`, the config and ratchet tests (`tests/config`, which `--changed` misses) and the rendered design scan of
# its own change (#973); every other branch runs everything above. (The `fast` testing mode is gone, #962.)
#
# Verifies the session's own checkout and every other checkout of this repository the session edited (recorded by
# the per-edit hooks, edit-root.sh): a session started in the main checkout that works in a worktree is verified
# there, not waved through because the main checkout is clean.

project_dir="${CLAUDE_PROJECT_DIR:-.}"
cd "$project_dir" || exit 0
. "$(dirname "$0")/edit-root.sh"

input=$(cat)
session_id=$(hook_get "$input" session_id)
: "${session_id:=unknown}"

# Cap consecutive blocks so an unfixable failure can't loop forever.
counter="${TMPDIR:-/tmp}/kando-verify-${session_id}"
blocks=$(cat "$counter" 2>/dev/null || echo 0)
if [ "$blocks" -ge 3 ]; then
  rm -f "$counter"
  echo '{"systemMessage":"verify hook: still failing after 3 attempts, letting Claude stop"}'
  exit 0
fi

# One row per run for the workflow retro (agent-workflow `aw-retro`, profile "Retro"): date, hook, ref, tier, specs, seconds, result, flaky, tree fingerprint.
# A verify row holds the step seconds in the specs column (#1127): lint=33,typecheck=64,design-detect=1,unit-tests=80,scan=0.
log_check() {
  local f
  f="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/agent-ledgers/checks.tsv" || return 0
  mkdir -p "${f%/*}" && (IFS=$'\t'; printf '%s\t%s\n' "$(date '+%F %T')" "$*") >>"$f"
}

# The checks run as background jobs (#1127): when the hook ends early (killed at its timeout, interrupted), no check may
# run on behind it; their output directories go with the hook in every case.
# A job is a chain of steps: the parent dies before its children (a dead chain starts no next step), and a `stop` flag
# in each jobs directory, set first, keeps a step that is just starting from running (review of PR #1128).
jobs_dirs=()
kill_tree() {
  local child children
  children=$(pgrep -P "$1" 2>/dev/null)
  kill "$1" 2>/dev/null
  for child in $children; do kill_tree "$child"; done
}
stop_jobs() {
  local child dir
  for dir in "${jobs_dirs[@]}"; do : >"$dir/stop"; done
  for child in $(pgrep -P $$ 2>/dev/null); do kill_tree "$child"; done
  [ ${#jobs_dirs[@]} -eq 0 ] || rm -rf "${jobs_dirs[@]}"
}
trap stop_jobs EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

main=$(kando_toplevel "$project_dir")
messages=()
SECONDS=0

# verify_root <root>: the checks in one checkout; exits 2 on the first failure.
verify_root() {
  local root=$1 where="" branch ahead
  cd "$root" || return 0
  [ "$root" = "$main" ] || where=" in $root"
  branch=$(git branch --show-current 2>/dev/null)

  # Prototype branches (proto/*, /aw-ui-design) are throwaway and never merged.
  case "$branch" in proto/*) return 0 ;; esac

  # This turn changed nothing here (turn-start.sh snapshot): a chat-only reply, also in a dirty tree, is not verified.
  kando_turn_unchanged "$session_id" "$root" && return 0

  # The base this branch targets (#955): `next` for a sprint branch, else `main`; any doubt reads as `main`.
  local base
  base=$(node scripts/sprint-base.mjs "$PWD" 2>/dev/null)
  [ "$base" = next ] || base=main

  # Nothing to verify: clean tree and no commits ahead of origin/<base>.
  ahead=$(git rev-list --count "origin/$base..HEAD" 2>/dev/null || echo 0)
  if [ -z "$(git status --porcelain)" ] && [ "$ahead" = "0" ]; then
    return 0
  fi

  # Fresh worktrees have no node_modules; don't block on a missing install.
  if [ ! -d node_modules ]; then
    messages+=("verify hook skipped${where}: node_modules missing: worktree symlink absent, see worktree.symlinkDirectories, then npx nuxt prepare")
    return 0
  fi
  [ -d .nuxt ] || npx nuxt prepare >/dev/null 2>&1

  # checks.tsv tier column: `-` for the full set, `sprint` on a sprint branch (#955).
  local tier=-
  [ "$base" = next ] && tier=sprint

  # Fingerprint of what the checks read (commit, uncommitted changes, untracked files, tier), logged as the last
  # column of the row. Skip stamp (owner decision 2026-11-19, after the 2026-11-13..20 trial: 39% of verify time
  # repeated a pass): when this branch's last verify row is a pass with the same fingerprint, nothing changed since
  # that pass, so the checks are skipped and a `skip` row is logged.
  local fp last
  fp=$({ kando_tree_inputs "$PWD"; echo "$tier"; } 2>/dev/null | shasum | cut -c1-12)
  last=$(awk -F'\t' -v b="${branch:--}" '$2 == "verify" && $3 == b { r = $7 "\t" $9 } END { print r }' \
    "$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/agent-ledgers/checks.tsv" 2>/dev/null)
  if [ "$last" = "pass"$'\t'"$fp" ]; then
    log_check verify "${branch:--}" "$tier" - 0 skip - "$fp"
    return 0
  fi

  # The checks run side by side (#1127): lint, typecheck and design:detect, one after another, in one background job while
  # the unit tests run in another, so the hook takes about as long as the longer of the two instead of the sum of all.
  # Lint never runs beside typecheck: `nuxt typecheck` rewrites `.nuxt/eslint.config.mjs`, which ESLint loads (the unit
  # tests read only `.nuxt/ui`, which it leaves alone). Every step runs, also after a failed one, and the hook waits for
  # both jobs (in a `wait`, so a TERM stops it at once). Each step writes "<exit code> <seconds>" to <label>.rc and its
  # output to <label>.out.
  local jobs_dir labels=(lint typecheck design-detect) label static_pid unit_pid
  jobs_dir=$(mktemp -d "${TMPDIR:-/tmp}/kando-verify-jobs.XXXXXX")
  jobs_dirs+=("$jobs_dir")
  step() {
    local label=$1 started=$SECONDS rc=0
    shift
    [ -e "$jobs_dir/stop" ] && return 0
    "$@" >"$jobs_dir/$label.out" 2>&1 || rc=$?
    echo "$rc $((SECONDS - started))" >"$jobs_dir/$label.rc"
  }
  { step lint npm run lint:ci; step typecheck npm run typecheck; step design-detect npm run design:detect; } &
  static_pid=$!
  if [ "$tier" = sprint ]; then
    # `--changed origin/next` runs the tests that import a changed file (base `next` implies the ref exists, sprint-base.mjs);
    # the config and ratchet tests read files, not imports, so `--changed` misses them (#973: PR #964 went red in CI).
    labels+=(unit-tests config-tests)
    { step unit-tests npx vitest run --changed "origin/$base" --passWithNoTests; step config-tests npx vitest run tests/config tests/scripts/e2e-gate.test.ts; } &
  else
    labels+=(unit-tests)
    { step unit-tests npx vitest run; } &
  fi
  unit_pid=$!
  wait "$static_pid" "$unit_pid"

  # Step seconds for the ledger row's fifth column (#1127), e.g. lint=33,typecheck=64,design-detect=1,unit-tests=80.
  local times="" failed=() rc secs
  for label in "${labels[@]}"; do
    { read -r rc secs <"$jobs_dir/$label.rc"; } 2>/dev/null || { rc=1; secs=0; }
    times+="${times:+,}$label=$secs"
    [ "$rc" = 0 ] || failed+=("$label")
  done
  if [ ${#failed[@]} -gt 0 ]; then
    echo $((blocks + 1)) >"$counter"
    log_check verify "${branch:--}" "$tier" "$times" "$SECONDS" "fail:${failed[0]}" - "$fp"
    {
      echo "Verification failed${where} at: ${failed[*]}"
      echo "Fix the problems below, then finish again."
      for label in "${failed[@]}"; do
        echo "--- $label"
        tail -40 "$jobs_dir/$label.out"
      done
    } >&2
    exit 2
  fi

  # Rendered Impeccable scan (contrast, tiny text) when a design-path file changed and was not scanned as it is now; on a
  # sprint branch too, judged on its own change against `origin/next` (#973).
  # Exit 2 = the scan could not run (no Chromium, failed build, server timeout): not a finding, so it warns and does not block.
  if [ -f scripts/design-scan.mjs ]; then
    # a background job in a `wait`, like the checks above: a TERM at the hook's timeout stops the scan's build and server too
    local scan_out scan_rc=0 scan_started=$SECONDS
    node scripts/design-scan.mjs >"$jobs_dir/scan.out" 2>&1 &
    wait $! || scan_rc=$?
    scan_out=$(cat "$jobs_dir/scan.out")
    times+=",scan=$((SECONDS - scan_started))"
    case "$scan_rc" in
      0) ;;
      2) messages+=("verify hook${where}: rendered design scan could not run, skipped: $(printf '%s' "$scan_out" | tail -5)") ;;
      *)
        echo $((blocks + 1)) >"$counter"
        log_check verify "${branch:--}" "$tier" "$times" "$SECONDS" fail:design-scan - "$fp"
        {
          echo "Verification failed${where} at: design-scan (node scripts/design-scan.mjs)"
          echo "Fix the problems below, then finish again."
          echo "$scan_out" | tail -40
        } >&2
        exit 2
        ;;
    esac
  fi
  log_check verify "${branch:--}" "$tier" "$times" "$SECONDS" pass - "$fp"
}

roots=("$main")
while IFS= read -r root; do
  [ -n "$root" ] && [ "$root" != "$main" ] && [ -d "$root" ] && roots+=("$root")
done < <(kando_recorded_roots "$session_id")

for root in "${roots[@]}"; do verify_root "$root"; done

rm -f "$counter"
if [ ${#messages[@]} -gt 0 ]; then
  hook_system_message_json "$(printf '%s\n' "${messages[@]}")"
fi
exit 0
