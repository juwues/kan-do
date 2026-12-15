#!/usr/bin/env bash
# Environment for the iOS build (docs/features/ios-spike.md). Source it: `. scripts/ios-env.sh`.
# Nothing is written to a shell profile. One-time setup (no sudo):
#   Xcode with an iOS simulator runtime   xcodebuild -version; xcrun simctl list runtimes
#   xcodegen + CocoaPods                  brew install xcodegen cocoapods   (`tauri ios init` would try `sudo gem install`)
#   Rust targets                          rustup target add aarch64-apple-ios aarch64-apple-ios-sim --toolchain 1.94
# 1.94 meets `rust-version` in src-tauri/Cargo.toml; rustup's default may be older. Xcode's "Build Rust Code" phase does
# not see this variable, so `src-tauri/gen/apple/project.yml` sets the same default there.
export RUSTUP_TOOLCHAIN="${RUSTUP_TOOLCHAIN:-1.94}"
export PATH="$HOME/.cargo/bin:$PATH"
