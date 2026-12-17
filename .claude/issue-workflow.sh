# shellcheck shell=bash
# issue-workflow config for kan-do: executable project facts for the agent-workflow orchestrate scripts
# (spec.sh, merge-pr.sh, guard.sh; template: agent-workflow reference/project-config.sh). Prose facts: issue-workflow.md.

# One port per concurrent worker (max 5 workers: dev-server ports, Playwright CPU, shared visual baselines).
WF_PORTS=3101-3105
WF_MAX_WORKERS=5
WF_LOAD_MAX=30   # worker starts hold at the load the E2E slot waits at (scripts/e2e-run.mjs), not 1.5 x CPUs: E2E runs take that slot themselves

# GitHub's issue status carries the phase alone (#909, agent-workflow docs/phase-label-cutover.md): no phase:* labels.
WF_PHASE_LABELS=off

# Risk areas (issue-workflow.md "Risk areas"): PRs touching these get a separate reviewer worker.
WF_RISK_GLOBS=(
  'store/**' composables/useTaskSync.ts 'integrations/**' 'server/**'
  composables/useBoardDndKit.ts composables/useBoardDragState.ts composables/useHeldWhileDragging.ts
  composables/useColumnStackCollapse.ts composables/useStackExpansion.ts
  lib/dataStorage.ts lib/secrets.ts 'utils/dataFile/**' composables/useWebDataTransfer.ts 'src-tauri/**'
  app.config.ts assets/css/main.css DESIGN.md
  'tests/e2e/snapshots/**'
)
WF_IGNORE_GLOBS=(package-lock.json 'tests/e2e/snapshots/**' '*.md' 'docs/**')
# Recorded baselines (visual PNGs, ARIA .yml, ui-catalog fingerprints): a prep conflict limited to them takes main's
# version and re-records the specs they belong to (wf_regen below) instead of needing a fix worker.
WF_REGEN_GLOBS=('tests/e2e/snapshots/**')
# The native-mobile file list (#1310). ONE list, shared by the iOS proof check below (wf_native_proof_check), the native-platforms
# rule's `paths:` (#1313) and the device-check trigger of agent-workflow (juwues/agent-workflow#231). Shell patterns: `*` crosses `/`.
# Not listed here: the `data-platform="ios"` / `"android"` rules in assets/css (wf_native_mobile_touched reads the diff for them).
WF_NATIVE_MOBILE_GLOBS=(
  'src-tauri/src/ios_*.rs' src-tauri/src/mobile.rs 'src-tauri/gen/apple/**' 'src-tauri/gen/android/**'
  src-tauri/tauri.ios.conf.json src-tauri/tauri.android.conf.json 'scripts/ios-*' 'scripts/android-*'
  plugins/desktop-shell.client.ts lib/androidStorage.ts assets/css/eink.css
)
# Device check (agent-workflow#231, #1313): a PR touching the native-mobile list gets the device-check helper, which runs the skill
# below within the profile's "Devices" section (matrix, may touch, never). By reference: no second glob list.
WF_DEVICE_GLOBS=("${WF_NATIVE_MOBILE_GLOBS[@]}")
WF_DEVICE_SKILL=mobile-verify
WF_REVIEW_LINES=400
WF_HOLD_LABELS="on-hold on-hold-after-spec do-not-merge"
WF_NO_WAIT_CI=1   # owner decision 2026-11-12: never wait for PR CI
WF_SPRINT=on      # user decision 2026-12-02: hand-offs sprint by default ("ohne Sprint" opts out per run)
WF_CHECKS_TSV="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/agent-ledgers/checks.tsv"

# Heavy non-worker jobs the machine budget counts as slots (agent-workflow#230 defines the hook; kan-do#1311 declares them): one line per
# job running now, nothing when idle, exit 0 whatever the tools say. `pgrep -x` matches the process name only; the JVM daemon is found
# through `ps` with the bracket trick (`[G]radleDaemon` does not match the awk line that carries it, as a `pgrep -f` pattern would).
wf_heavy_jobs() {
  local pid
  for pid in $(pgrep -x xcodebuild 2>/dev/null || true); do echo "xcodebuild ($pid)"; done
  for pid in $(pgrep -x launchd_sim 2>/dev/null || true); do echo "simulator (launchd_sim $pid)"; done
  ps -axo pid=,command= 2>/dev/null | awk '/[G]radleDaemon/ { print "gradle daemon (" $1 ")" }' || true
  return 0
}

# cwd: the PR worktree (base merged in).
wf_verify() { npm run verify; }
wf_build_needed() { git diff --name-only "$1"...HEAD | grep -Eq '^(nuxt\.config\.ts|package\.json|app\.config\.ts|server/)'; }
wf_build() { npm run build; }
# every prep: a UI diff runs tests/config (ratchets, lock-in); fix workers' `vitest --changed` misses them (main red after PR 712)
wf_prep_check() { if git diff --name-only "$1"...HEAD | grep -Eq '\.(vue|css)$|^app\.config\.ts$'; then npx vitest run tests/config; fi; }
# Orca worktrees have their own node_modules; the lockfile rewrite of a local install is never committed (CLAUDE.md).
# $@ = the conflicted baseline files: tests/e2e/snapshots/<spec>[.spec.ts]/<file> -> tests/e2e/<spec>.spec.ts, re-recorded on
# a production build on a free port (never :3000 beside a dev server, CLAUDE.md "Visual regression baselines").
wf_regen() {
  local port specs
  specs=$(printf '%s\n' "$@" | sed -n 's#^tests/e2e/snapshots/\([^/]*\)/.*#\1#p' | sed 's/\.spec\.ts$//' | sort -u | sed 's#.*#tests/e2e/&.spec.ts#')
  [ -n "$specs" ] || { echo "wf_regen: no spec found for $*"; return 1; }
  port=$(node -e 'const s=require("net").createServer();s.listen(0,()=>{console.log(s.address().port);s.close()})') || return 1
  # shellcheck disable=SC2086
  VR_EXACT=1 PORT=$port npm run test:e2e -- $specs --update-snapshots --reporter=line >/dev/null 2>&1 || { echo "wf_regen: re-recording failed for $(echo $specs)"; return 1; }
}
wf_install() { npx npm@11.19.0 install --no-audit --no-fund && git checkout -- package-lock.json; }

# cwd: the main checkout. Only when it is on main (never git pull); dependency installs via npm 11.19 (CLAUDE.md).
wf_after_merge() {
  if [ "$(git branch --show-current)" != main ]; then echo "main checkout not on main: skipped the fast-forward"; else
    local before; before=$(git rev-parse HEAD)
    git fetch -q origin main && git merge -q --ff-only origin/main || { echo "ff-only to origin/main failed"; return 1; }
    if git diff --name-only "$before" HEAD | grep -qx package.json; then npx npm@11.19.0 install; fi
    wf_devices_after_merge "$before"
  fi
  .claude/hooks/cleanup-merged.sh
}

# Kan-do Dev on the user's devices (#1308, docs/release.md "Kan-do Dev (devices)"): a merge that touches the native-mobile
# list (wf_native_mobile_touched, #1310) starts `npm run devices:deploy` of main, detached; it installs only on the
# allow-listed devices and waits for other xcodebuild or Gradle builds itself. $1 = HEAD before the fast-forward.
# Prints one line for the after-merge report and never fails the step.
wf_devices_after_merge() {
  local files patch out
  declare -F wf_native_mobile_touched >/dev/null || { echo "devices: skipped (no native-mobile list yet, #1310)"; return 0; }
  files=$(git diff --name-only "$1" HEAD 2>/dev/null) || { echo "devices: skipped (no diff from $1)"; return 0; }
  patch=$(git diff -U0 "$1" HEAD -- assets/css 2>/dev/null)
  wf_native_mobile_touched "$files" "$patch" || { echo "devices: no native-mobile change"; return 0; }
  out=$(npm run --silent devices:deploy 2>&1) || { echo "devices: deploy did not start: $(printf '%s\n' "$out" | tail -1)"; return 0; }
  echo "devices: deploy of main $(git rev-parse --short HEAD) started ($(printf '%s\n' "$out" | sed -n 's/.*Log: //p' | tail -1))"
}

# Cloudflare Workers Builds deploy of main to the dev instance (ADR 021 "Dev instance", #946; production follows releases),
# read from its GitHub check run "Workers Builds: kando-dev" on origin/main (cwd: main checkout, after the fast-forward;
# the `kando` run on main is a no-op build); not green -> file an inbox issue.
# Then the feedback relay's state (wf_relay_check below).
wf_deploy_check() {
  local sha run
  sha=$(git rev-parse origin/main)
  run=$(gh api "repos/{owner}/{repo}/commits/$sha/check-runs" --jq '[.check_runs[] | select(.name == "Workers Builds: kando-dev")][0] | "\(.status) \(.conclusion)"') || { echo "deploy: lookup failed"; return 0; }
  case "$run" in
    "null null"|"") echo "deploy: Workers Builds not started yet for main (${sha:0:7}); check again later" ;;
    "completed success") echo "deploy: Workers Builds success" ;;
    completed*) echo "deploy: Workers Builds ${run#completed }"; echo "deploy not green: file an inbox issue" ;;
    *) echo "deploy: Workers Builds ${run%% *}" ;;
  esac
  wf_relay_check
}

# Feedback relay of the production Worker (#852): one empty probe (never filed) tells a missing FEEDBACK_GITHUB_TOKEN
# secret from a healthy relay. Prints one line, always returns 0. Setting the secret is the user's step: an agent never
# runs `wrangler secret put` and never deploys by hand.
wf_relay_check() {
  local root line rc=0
  root=$(git rev-parse --show-toplevel) || return 0
  [ -f "$root/scripts/feedback-relay-check.mjs" ] || return 0
  line=$(node "$root/scripts/feedback-relay-check.mjs" 2>/dev/null) || rc=$?
  echo "${line:-feedback relay: check did not run}"
  if [ "$rc" -eq 1 ]; then echo "feedback relay not configured: tell the user (the Worker secret is theirs to set) and file an inbox issue unless one is open"; fi
  return 0
}

# Hosted preview of a design prototype (ADR 021 "Prototype previews"): Workers Builds turns every pushed proto/* branch into a
# gated Worker Preview. cwd: any checkout of kan-do. $1 = the branch. Prints the URL once the build of the pushed head
# succeeded (waits up to WF_PREVIEW_WAIT s, default 540: call it with a 10-minute Bash timeout); return 1 = no hosted
# preview (not pushed, failed, still building).
wf_proto_preview_url() {
  local sha run i=0 wait=${WF_PREVIEW_WAIT:-540} root
  root=$(git rev-parse --show-toplevel) || return 1
  sha=$(git ls-remote origin "refs/heads/$1" | cut -f1)
  [ -n "$sha" ] || { echo "preview: $1 is not pushed" >&2; return 1; }
  while :; do
    run=$(gh api "repos/{owner}/{repo}/commits/$sha/check-runs" --jq '[.check_runs[] | select(.name == "Workers Builds: kando")][0] | "\(.status) \(.conclusion)"' 2>/dev/null) || run=""
    case "$run" in
      "completed success") node "$root/scripts/workers-preview.mjs" url "$1"; return 0 ;;
      completed*) echo "preview: Workers Builds ${run#completed } for $1 (${sha:0:7})" >&2; return 1 ;;
      # no Workers Builds check run for the head after 60 s: none is coming (dashboard steps not done), skip the 540 s wait
      "null null"|"") [ "$i" -lt 60 ] || { echo "preview: no Workers Builds check run for $1 (${sha:0:7}), not configured?" >&2; return 1; } ;;
    esac
    [ $((i += 20)) -le "$wait" ] || { echo "preview: Workers Builds not done after ${wait}s for $1 (${sha:0:7})" >&2; return 1; }
    sleep 20
  done
}
# Removes the Worker Preview of a proto branch (needs `wrangler login` or CLOUDFLARE_API_TOKEN). One that stays is gated,
# files no feedback, and Workers Free evicts the oldest beyond 100 previews.
wf_proto_preview_delete() { node "$(git rev-parse --show-toplevel)/scripts/workers-preview.mjs" delete "$1" >/dev/null 2>&1 || { echo "preview of $1 not deleted (wrangler not logged in?)"; return 1; }; }

# The 'E2E-specs:' line must name every spec the gate selects for the PR head (#699: ui-catalog was missed twice, a rule
# in the profile was not enough). The gate runs on the diff with the PR's own E2E-specs lines removed, so the line cannot
# satisfy itself; tier full / skip / style and anything the gate cannot answer pass (the merge hook decides those).
# $3 = the PR's base (default main; next for a sprint PR, #955), so the gate picks the tier the merge will run.
# WF_CHANGED_HEAD replaces HEAD (empty: no git narrowing, so a test does not depend on the branch it runs on).
wf_e2e_selection_check() {
  local root; root=$(git rev-parse --show-toplevel 2>/dev/null)
  [ -n "$root" ] && [ -f "$root/scripts/e2e-gate.mjs" ] && command -v node >/dev/null && command -v jq >/dev/null || return 0
  local files decision named missing spec
  files=$(printf '%s\n' "$2" | jq -R 'select(length > 0) | {path: .}' | jq -s .) || return 0
  decision=$(jq -n --argjson files "$files" --arg head "${WF_CHANGED_HEAD-$(git rev-parse HEAD 2>/dev/null)}" --arg base "${3:-main}" '{files: $files, body: "", baseRefName: $base, headRefOid: $head}' \
    | (cd "$root" && node --disable-warning=ExperimentalWarning scripts/e2e-gate.mjs 2>/dev/null)) || return 0
  [ "$(printf '%s' "$decision" | jq -r '.tier // empty')" ] || return 0
  case "$(printf '%s' "$decision" | jq -r .tier)" in targeted|sprint) ;; *) return 0 ;; esac
  named=" $(grep '^E2E-specs:' "$1" | sed 's/^E2E-specs://' | tr '\n\r,' '   ' | tr -s ' ') "
  missing=""
  for spec in $(printf '%s' "$decision" | jq -r '.specs[]'); do
    case "$named" in *" $spec "*) ;; *) missing="$missing $spec" ;; esac
  done
  [ -z "$missing" ] || { echo "the 'E2E-specs:' line misses spec(s) the pre-merge gate selects for this diff:$missing. Run them (PORT=<free> npm run test:e2e -- <files>) and add them to the line, or run 'gh pr view <pr> --json files,body,baseRefName,headRefOid | node scripts/e2e-gate.mjs' for the full decision (#699)"; return 1; }
}

# True when a file of the list $1 (newline separated) matches WF_NATIVE_MOBILE_GLOBS, or when the CSS patch $2 adds or removes a
# `data-platform="ios"` / `"android"` selector (assets/css/utilities.css). Used by wf_native_proof_check, agent-workflow#231.
wf_native_mobile_touched() {
  local f g
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    for g in "${WF_NATIVE_MOBILE_GLOBS[@]}"; do
      # shellcheck disable=SC2254
      case "$f" in $g) return 0 ;; esac
    done
  done <<<"$1"
  printf '%s\n' "$2" | grep -Eq '^[+-][^+-].*data-platform="?(ios|android)' && return 0
  return 1
}

# #1310: a diff that touches the native-mobile list proves itself on an iPhone and an iPad simulator. The body carries
# `## iOS native proof` with the tables `scripts/ios-scrollviews.sh` prints (a `== iPhone ·` and a `== iPad ·` header line), or
# the single line `iOS native proof: n/a (<reason>)` (an Android-only or docs-only edit of a listed file). $1 body file, $2 changed
# files, $3 base branch. WF_CHANGED_PATCH (the `assets/css` patch) replaces the git diff, like WF_CHANGED_FILES does for the files.
wf_native_proof_check() {
  local patch="" base
  if [ -n "${WF_CHANGED_PATCH+x}" ]; then patch=$WF_CHANGED_PATCH
  elif base=$(git merge-base HEAD "origin/${3:-main}" 2>/dev/null); then patch=$(git diff -U0 "$base" HEAD -- assets/css 2>/dev/null)
  fi
  wf_native_mobile_touched "$2" "$patch" || return 0
  grep -Eq '^iOS native proof: n/a \(.+\)' "$1" && return 0
  if grep -Eqi '^#+ *iOS native proof' "$1" && grep -q '^== iPhone ·' "$1" && grep -q '^== iPad ·' "$1"; then return 0; fi
  echo "this PR touches the native-mobile list (WF_NATIVE_MOBILE_GLOBS in .claude/issue-workflow.sh, or a data-platform rule in assets/css) but the body has no '## iOS native proof' section with the tables of 'bash scripts/ios-scrollviews.sh' (a '== iPhone ·' and a '== iPad ·' header line each; both simulators, #1310). A diff that needs no iOS proof (Android only, docs) writes 'iOS native proof: n/a (<reason>)'"
  return 1
}

# The pre-merge gate adds the specs on this line to its tier. A diff that touches UI source files also needs the
# Pattern-check record (#586; rule: .claude/rules/ui-patterns.md): valid `Pattern:` lines, and for a `diverged from`
# line a `Rule candidate:` line (#587). Skipped, never failed, when git cannot say what the diff touches.
# A sprint PR (#955, agent-workflow sprint mode) carries a line-leading `Sprint: next`: its diff and the gate's selection
# are read against origin/next; the Pattern lines and the design review stay required (#973).
wf_pr_body_check() {
  grep -q '^E2E-specs:' "$1" || { echo "missing the 'E2E-specs: a b c' line (basenames of the E2E specs you ran; spelled with the hyphen). A diff the gate skips (docs, unit tests) writes 'E2E-specs: none' (a leading none names no spec, as in the gate; #915); any other diff names the specs the gate selects, which a later refusal lists"; return 1; }
  [ "$(grep -c '^E2E-specs:' "$1")" -eq 1 ] || { echo "more than one line starts with 'E2E-specs:': keep one and edit it in place (the merge gate reads every such line as spec names)"; return 1; }
  local base lines bad specs into=main
  # `next` = INTEGRATION_BRANCH of scripts/sprint-base.mjs (tests/config/sprint-profile.test.ts keeps them equal)
  grep -Eq '^Sprint:[[:space:]]*next[[:space:]]*$' "$1" && into=next
  specs=$(grep '^E2E-specs:' "$1" | sed 's/^E2E-specs://' | tr -d '\r')
  # same rule as bodySpecNames in scripts/e2e-gate.mjs: a line whose first word is `none` names no spec, the rest is a comment (#915)
  case "$(printf '%s' "$specs" | tr -s ' \t,' '\n\n\n' | grep -m1 . | tr '[:upper:]' '[:lower:]')" in none) specs="" ;; esac
  bad=$(printf '%s\n' "$specs" | tr ' ' '\n' | grep -Ev '^[A-Za-z0-9_-]*$' | head -1)
  [ -z "$bad" ] || { echo "the 'E2E-specs:' line holds only spec basenames separated by spaces; '$bad' is not one (put results on another line)"; return 1; }
  local root; root=$(git rev-parse --show-toplevel 2>/dev/null)
  if [ -n "$root" ] && [ -d "$root/tests/e2e" ]; then
    for bad in $specs; do
      [ -n "$(find "$root/tests/e2e" -name "$bad.spec.ts" -print -quit)" ] || { echo "the 'E2E-specs:' line names '$bad', but no tests/e2e/**/$bad.spec.ts exists (a name written from memory escaped three PRs, wave 3)"; return 1; }
    done
  fi
  # WF_CHANGED_FILES (newline list, may be empty) replaces the git diff: tests pin the file list so the result does not depend on the checkout's branch (#925)
  local changed
  if [ -n "${WF_CHANGED_FILES+x}" ]; then changed=$WF_CHANGED_FILES
  else
    base=$(git merge-base HEAD "origin/$into" 2>/dev/null) || return 0
    changed=$(git diff --name-only "$base" HEAD 2>/dev/null)
  fi
  wf_e2e_selection_check "$1" "$changed" "$into" || return 1
  wf_native_proof_check "$1" "$changed" "$into" || return 1
  # Theme and CSS changes (app.config.ts, assets/) are UI too: the design review is a hard gate for them (#342 skipped it).
  printf '%s\n' "$changed" | grep -Eq '^(components/.*\.vue|pages/.*\.vue|layouts/|app\.vue$|app\.config\.ts$|assets/)' || return 0
  local grammar="Pattern grammar (.claude/rules/ui-patterns.md): 'Pattern: <user job> → reused <Element>' | '→ aligned with <Element>' | '→ diverged from <Element>: <reason>' | '→ new (no existing pattern; searched: <terms>)' | 'Pattern: none (<why>)'"
  # a sprint PR too: the design gate runs in the sprint build since #973
  grep -Eqi '^#+ *Design review' "$1" || { echo "this PR touches UI source files but the body has no '## Design review' section with the review's findings or the concrete error (hard gate, profile 'Design quality')"; return 1; }
  printf '%s\n' "$changed" | grep -Eq '^(components/.*\.vue|pages/.*\.vue|layouts/|app\.vue$)' || return 0
  lines=$(grep -E '^[-* ]*Pattern:' "$1")
  [ -n "$lines" ] || { echo "this PR touches UI source files but the body has no 'Pattern:' line (Pattern check, #586). $grammar"; return 1; }
  bad=$(printf '%s\n' "$lines" | grep -Ev '^[-* ]*Pattern: (none \(.+\)|.+ (→|->) (reused .+|aligned with .+|diverged from .+: *[^ ].*|new \(.+\)))$' | head -1)
  [ -z "$bad" ] || { echo "invalid Pattern line: '$bad'. $grammar"; return 1; }
  if printf '%s\n' "$lines" | grep -Eq '(→|->) diverged from'; then
    grep -Eq '^[-* ]*Rule candidate: (#[0-9]+|none \(.+\))' "$1" || { echo "a 'diverged from' Pattern line needs 'Rule candidate: #<n>' or 'Rule candidate: none (<reason>)' (skill design-rule, #587)"; return 1; }
  fi
}
