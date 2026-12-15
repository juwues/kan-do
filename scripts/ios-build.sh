#!/usr/bin/env bash
# Builds the iOS app (iPhone + iPad, docs/features/ios-spike.md):
#   npm run ios:build              -> simulator app (arm64, debug), installed and started on a booted simulator if any
#   npm run ios:build -- --device  -> signed device build (release, development signing), installed on the plugged-in
#                                     iPhone/iPad if one is connected; needs APPLE_DEVELOPMENT_TEAM (Xcode > Settings >
#                                     Accounts; the one-time device registration: ios-spike.md "Build and run")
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
  DEVICE=$(xcrun devicectl list devices 2>/dev/null | awk '/physical/ && / connected/ { for (i = 1; i <= NF; i++) if ($i == "(UDID)") print $(i - 1) }' | head -1)
  if [ -z "$DEVICE" ]; then
    echo "IPA: $PWD/$IPA (no device connected, not installed)"
    exit 0
  fi
  PAYLOAD=$(mktemp -d)
  unzip -q "$IPA" -d "$PAYLOAD"
  xcrun devicectl device install app --device "$DEVICE" "$PAYLOAD/Payload/kan-do.app"
  rm -rf "$PAYLOAD"
  # Fails until the profile is trusted on the device (Settings > General > VPN & Device Management); the install stands.
  xcrun devicectl device process launch --device "$DEVICE" "$BUNDLE_ID" || true
  exit 0
fi

cargo tauri ios build --target aarch64-sim --debug --ci "$@"
APP=src-tauri/gen/apple/build/arm64-sim/kan-do.app
echo "App: $PWD/$APP ($(du -sh "$APP" | cut -f1))"
if xcrun simctl list devices booted | grep -q Booted; then
  xcrun simctl install booted "$APP"
  xcrun simctl launch booted "$BUNDLE_ID"
fi
