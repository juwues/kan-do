#!/usr/bin/env bash
# Proves a native-feel change on an iPhone AND an iPad simulator (#1310, docs/features/ios-spike.md "Build and run"):
# installs the current simulator build on both, starts it, and prints one table per device with the native scroll views of
# the running app: the root `WKScrollView` and every `WKChildScrollView` (WebKit builds one per overflowing scroller),
# their content size against their bounds and `bounces` / `alwaysBounceVertical`. Paste the output into the PR body
# (`## iOS native proof`); `wf_pr_body_check` asks for it when the diff touches `WF_NATIVE_MOBILE_GLOBS`.
#
#   bash scripts/ios-scrollviews.sh [options]
#     --iphone <udid|name>   the iPhone simulator (default: a booted iPhone, else "iPhone 17", else the newest of the class)
#     --ipad <udid|name>     the iPad simulator (default: a booted iPad, else "iPad Pro 11-inch (M5)", else the newest)
#     --build                build first (`ios-build.sh --no-install`: one build serves both devices)
#     --no-install           use the app that is installed on each device
#     --save <file>          also write the tables to <file> (a "before" table, e.g. from main)
#     --before <file>        print what differs from a table saved earlier (the commit in the header is ignored)
#
# Simulators this script boots are shut down again on every exit path; one that was booted before stays booted. Nothing
# opens the Simulator window. The app is installed and launched (a fresh start on the board); the `lldb` attach reads the
# views and detaches, and pauses the app for a moment. A physical device is never touched.
set -euo pipefail
CALLER_DIR=$PWD
cd "$(dirname "$0")/.."
BUNDLE_ID=io.github.jaylouiz.kando
APP=src-tauri/gen/apple/build/arm64-sim/kan-do.app
IPHONE_ARG="" IPAD_ARG="" BUILD=0 INSTALL=1 SAVE="" BEFORE=""
BOOTED_BY_US=()

die() { echo "ios-scrollviews: $*" >&2; exit 1; }
need() { [ -n "${2:-}" ] || die "$1 needs a value"; }
while [ $# -gt 0 ]; do
  case "$1" in
    --iphone) need "$@"; IPHONE_ARG=$2; shift 2 ;;
    --ipad) need "$@"; IPAD_ARG=$2; shift 2 ;;
    --save) need "$@"; SAVE=$2; shift 2 ;;
    --before) need "$@"; BEFORE=$2; shift 2 ;;
    --build) BUILD=1; shift ;;
    --no-install) INSTALL=0; shift ;;
    -h | --help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown argument '$1' (--help lists the options)" ;;
  esac
done
# --save and --before are paths relative to where the script was called, not to the repo root
case "$SAVE" in "" | /*) ;; *) SAVE=$CALLER_DIR/$SAVE ;; esac
case "$BEFORE" in "" | /*) ;; *) BEFORE=$CALLER_DIR/$BEFORE ;; esac
[ -z "$BEFORE" ] || [ -f "$BEFORE" ] || die "--before: no such file '$BEFORE'"

cleanup() {
  local udid
  for udid in ${BOOTED_BY_US[@]+"${BOOTED_BY_US[@]}"}; do
    xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# $1 class (iPhone|iPad), $2 the --iphone/--ipad value, $3 the preferred name -> "<udid>\t<name>\t<runtime>\t<state>"
pick() {
  local row
  row=$(xcrun simctl list devices available | awk -v class="$1" -v prefer="$3" -v want="$2" -f scripts/ios-pick-simulator.awk)
  [ -n "$row" ] || die "no available $1 simulator${2:+ matches '$2'} (xcrun simctl list devices available)"
  printf '%s' "$row"
}

# The state of one simulator right now (Booted, Shutdown, ...).
state_of() { xcrun simctl list devices | awk -v udid="$1" 'index($0, udid) { s = $0; sub(/^.*\) \(/, "", s); sub(/\).*$/, "", s); print s; exit }'; }

# Boots the simulator when it is not booted (remembering that we did), waits until it is usable.
ensure_booted() {
  local state
  state=$(state_of "$1")
  if [ "$state" = Shutdown ]; then
    xcrun simctl boot "$1" >/dev/null 2>&1 || true
    BOOTED_BY_US+=("$1") # only a device that was shut down: one that is Booting or Shutting Down is not ours
  fi
  xcrun simctl bootstatus "$1" -b >/dev/null 2>&1 || die "$2: the simulator did not finish booting"
}

# Pid of the running app on a simulator, empty when it is not running.
app_pid() {
  xcrun simctl spawn "$1" launchctl list 2>/dev/null | awk -v id="UIKitApplication:$BUNDLE_ID" 'index($3, id) && $1 != "-" { print $1; exit }' || true
}

# lldb attaches, reads the scroll views of every window and detaches.
read_views() {
  lldb -p "$1" --batch \
    -o 'expr -l objc -O -- @import UIKit; @import CoreGraphics; NSMutableString *out = [NSMutableString string]; NSMutableArray *kdq = [NSMutableArray array]; for (id window in [(UIApplication *)[UIApplication sharedApplication] windows]) { [kdq addObject:window]; } while ([kdq count]) { NSObject *view = (NSObject *)[kdq objectAtIndex:0]; [kdq removeObjectAtIndex:0]; for (id sub in (NSArray *)[view subviews]) { [kdq addObject:sub]; } NSString *name = NSStringFromClass((Class)[view class]); if ([name hasPrefix:@"WK"] && [name hasSuffix:@"ScrollView"]) { [out appendFormat:@"%@ bounces=%d alwaysBounceVertical=%d content=%@ bounds=%@\n", name, (int)[[view valueForKey:@"bounces"] boolValue], (int)[[view valueForKey:@"alwaysBounceVertical"] boolValue], [view valueForKey:@"contentSize"], [view valueForKey:@"bounds"]]; } } out' \
    -o 'detach' 2>&1 | grep -E '^WK[A-Za-z]*ScrollView ' || true
}

# One device: boot, install, start, read, print its table. $1 class, $2 "<udid>\t<name>\t<runtime>\t<state>".
prove() {
  local udid name runtime label pid views i
  IFS=$'\t' read -r udid name runtime _ <<<"$2"
  label="$1 · $name ($udid) · $runtime · $BUILD_ID"
  ensure_booted "$udid" "$name"
  if [ "$INSTALL" = 1 ]; then
    [ -d "$APP" ] || die "$name: no build at $APP (--build, or npm run ios:build)"
    xcrun simctl install "$udid" "$APP" || die "$name: install failed"
  fi
  xcrun simctl get_app_container "$udid" "$BUNDLE_ID" >/dev/null 2>&1 || die "$name: kan-do is not installed (--build, or npm run ios:build)"
  xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1 || true
  xcrun simctl launch "$udid" "$BUNDLE_ID" >/dev/null || die "$name: the app did not launch"
  pid=""
  for i in $(seq 1 30); do
    pid=$(app_pid "$udid" || true)
    [ -z "$pid" ] || break
    sleep 1
  done
  [ -n "$pid" ] || die "$name: the app is not running 30 s after the launch"
  sleep 4 # the web view builds its scroll views after the first paint
  views=$(read_views "$pid")
  [ -n "$views" ] || die "$name: no WK scroll view found in the running app"
  echo "== $label =="
  printf '%s\n' "$views" | awk -f scripts/ios-scrollviews-table.awk
  echo
}

# The header names the commit the INSTALLED build came from (ios-build.sh stamps it), not HEAD: a stale .app must not pass as
# proof of this change. A missing stamp reads `unstamped-build`; `--no-install` reads `installed-app` (what is on the device).
HEAD_SHA=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)
BUILD_ID=installed-app
IPHONE=$(pick iPhone "$IPHONE_ARG" "iPhone 17")
IPAD=$(pick iPad "$IPAD_ARG" "iPad Pro 11-inch (M5)")
[ "$BUILD" = 0 ] || bash scripts/ios-build.sh --no-install
if [ "$INSTALL" = 1 ]; then
  BUILD_ID=$(cat "${APP%/*}/kan-do.commit" 2>/dev/null || echo unstamped-build)
  if [ "${BUILD_ID%+dirty}" != "$HEAD_SHA" ]; then
    echo "ios-scrollviews: warning: the build at $APP is from '$BUILD_ID', HEAD is '$HEAD_SHA' (--build rebuilds it); the table says '$BUILD_ID'" >&2
  fi
fi
OUT=$(mktemp)
trap 'rm -f "$OUT"; cleanup' EXIT
# no pipe: a subshell would lose BOOTED_BY_US and the trap, and a failed device must leave no half table
prove iPhone "$IPHONE" >"$OUT"
prove iPad "$IPAD" >>"$OUT"
cat "$OUT"
[ -z "$SAVE" ] || cp "$OUT" "$SAVE"
if [ -n "$BEFORE" ]; then
  echo "== changed against $BEFORE =="
  strip() { sed -E 's/ · [^ ]+ ==$/ ==/' "$1"; }
  diff <(strip "$BEFORE") <(strip "$OUT") && echo "(no difference)" || true
fi
