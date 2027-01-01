#!/usr/bin/env bash
# Makes the newest released Xcode of a GitHub Mac the active one (.github/workflows/app-store.yml). The image's default is
# often older, and a beta never builds a store version. Xcode 26 is the oldest App Store Connect takes.
set -euo pipefail
xcode="$(ls -d /Applications/Xcode_[0-9]*.app 2>/dev/null | grep -viE 'beta|_rc|release_candidate' | sort -V | tail -1)"
[[ "$xcode" =~ Xcode_(2[6-9]|[3-9][0-9])[._] ]] || { echo "::error::No released Xcode 26 or newer on this runner"; exit 1; }
sudo xcode-select --switch "$xcode/Contents/Developer"
xcodebuild -version
