#!/usr/bin/env bash
# Builds the arm64 release APK of the Android build (docs/features/android-boox-spike.md):
#   npm run android:build            -> src-tauri/gen/android/app/build/outputs/apk/universal/release/*.apk
# Release Rust profile, arm64 only (the Boox Go 10.3), signed with the debug keystore (~/.android/debug.keystore,
# created here when missing; never a release key). Toolchain and env: scripts/android-env.sh.
# `npm run android:release` runs this build, then re-signs the APK with the release keystore (docs/release-android.md).
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/android-env.sh

KEYSTORE="$HOME/.android/debug.keystore"
if [ ! -f "$KEYSTORE" ]; then
  mkdir -p "$HOME/.android"
  keytool -genkeypair -v -keystore "$KEYSTORE" -storepass android -alias androiddebugkey -keypass android \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" >/dev/null
fi

cargo tauri android build --apk --target aarch64 --ci "$@"

APK=$(ls -t src-tauri/gen/android/app/build/outputs/apk/*/release/*.apk | head -1)
echo "APK: $PWD/$APK ($(du -h "$APK" | cut -f1))"
