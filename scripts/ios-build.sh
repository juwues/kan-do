#!/usr/bin/env bash
# Builds the iOS app (iPhone + iPad, docs/features/ios-spike.md):
#   npm run ios:build              -> simulator app (arm64, debug), installed and started on a booted simulator if any
#   npm run ios:build -- --device  -> signed device build (release, development signing), installed on the physical
#                                     iPhone/iPad that is connected or paired and available (scripts/ios-pick-device.awk;
#                                     none: says so and leaves the IPA); needs APPLE_DEVELOPMENT_TEAM (Xcode > Settings >
#                                     Accounts; the one-time device registration: ios-spike.md "Build and run")
#   npm run ios:build -- --no-install -> only builds (scripts/ios-scrollviews.sh installs by UDID itself)
# The simulator app is installed and started on EVERY booted simulator, by UDID (#1310: `booted` picks one of several).
# Toolchain and env: scripts/ios-env.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/ios-env.sh
BUNDLE_ID=io.github.jaylouiz.kando

if [ "${1:-}" = "--device" ]; then
  shift
  : "${APPLE_DEVELOPMENT_TEAM:?set APPLE_DEVELOPMENT_TEAM to your Apple team id (Xcode > Settings > Accounts)}"
  # A free Personal Team can only sign development builds; Tauri's default export is App Store Connect.
  cargo tauri ios build --target aarch64 --export-method debugging --ci "$@"
  IPA=src-tauri/gen/apple/build/arm64/kan-do.ipa
  DEVICES=$(xcrun devicectl list devices 2>/dev/null || true)
  DEVICE=$(printf '%s\n' "$DEVICES" | awk -f scripts/ios-pick-device.awk | head -1)
  if [ -z "$DEVICE" ]; then
    {
      echo "IPA: $PWD/$IPA"
      echo "NOT INSTALLED: no physical iPhone/iPad is connected or paired and available (xcrun devicectl list devices)."
      echo "Real devices devicectl lists (a simulator never counts):"
      printf '%s\n' "$DEVICES" | awk '/\(UDID\)/ && !/simulated/ { gsub(/  +/, " "); print "  " $0 }'
      echo "Unlock the phone and plug it in or join its network, then run this again (the IPA is built)."
    } >&2
    exit 0
  fi
  PAYLOAD=$(mktemp -d)
  trap 'rm -rf "$PAYLOAD"' EXIT
  unzip -q "$IPA" -d "$PAYLOAD"
  xcrun devicectl device install app --device "$DEVICE" "$PAYLOAD/Payload/kan-do.app"
  rm -rf "$PAYLOAD"
  # Fails until the profile is trusted on the device (Settings > General > VPN & Device Management); the install stands.
  xcrun devicectl device process launch --device "$DEVICE" "$BUNDLE_ID" || true
  exit 0
fi

NO_INSTALL=0
BUILD_ARGS=()
for arg in "$@"; do
  if [ "$arg" = --no-install ]; then NO_INSTALL=1; else BUILD_ARGS+=("$arg"); fi
done
cargo tauri ios build --target aarch64-sim --debug --ci ${BUILD_ARGS[@]+"${BUILD_ARGS[@]}"}
APP=src-tauri/gen/apple/build/arm64-sim/kan-do.app
# the commit the app was built from, for scripts/ios-scrollviews.sh (a stale build must not pass as proof of HEAD)
{ git rev-parse --short HEAD 2>/dev/null || echo unknown; } | tr -d '\n' >"${APP%/*}/kan-do.commit"
[ -z "$(git status --porcelain --untracked-files=no 2>/dev/null)" ] || printf '+dirty' >>"${APP%/*}/kan-do.commit"
echo "App: $PWD/$APP ($(du -sh "$APP" | cut -f1))"
if [ "$NO_INSTALL" = 0 ]; then
  for udid in $(xcrun simctl list devices booted | grep -Eo '[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}'); do
    xcrun simctl install "$udid" "$APP" && xcrun simctl launch "$udid" "$BUNDLE_ID" || echo "ios-build: skipped simulator $udid (install or launch failed; a watchOS or tvOS simulator cannot take the app)" >&2
  done
fi
