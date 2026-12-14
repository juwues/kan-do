#!/usr/bin/env bash
# Builds the iOS app (iPhone + iPad, docs/features/ios-spike.md):
#   npm run ios:build              -> simulator app (arm64, debug), installed and started on a booted simulator if any
#   npm run ios:build -- --device  -> signed device build; needs your Apple team in APPLE_DEVELOPMENT_TEAM (not set up yet)
# Toolchain and env: scripts/ios-env.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/ios-env.sh

if [ "${1:-}" = "--device" ]; then
  shift
  : "${APPLE_DEVELOPMENT_TEAM:?set APPLE_DEVELOPMENT_TEAM to your Apple team id (Xcode > Settings > Accounts)}"
  cargo tauri ios build --target aarch64 --ci "$@"
  exit 0
fi

cargo tauri ios build --target aarch64-sim --debug --ci "$@"
APP=src-tauri/gen/apple/build/arm64-sim/kan-do.app
echo "App: $PWD/$APP ($(du -sh "$APP" | cut -f1))"
if xcrun simctl list devices booted | grep -q Booted; then
  xcrun simctl install booted "$APP"
  xcrun simctl launch booted io.github.jaylouiz.kando
fi
