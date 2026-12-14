#!/usr/bin/env bash
# Environment for the Android build (docs/features/android-boox-spike.md). Source it: `. scripts/android-env.sh`.
# Nothing is written to a shell profile. Overridable: set any of these before sourcing.
#   JDK 17          brew install openjdk@17
#   Android SDK     brew install --cask android-commandlinetools, then sdkmanager (platform-tools,
#                   platforms;android-36, build-tools;35.0.0, ndk;27.3.13750724)
#   Rust target     rustup target add aarch64-linux-android --toolchain 1.94
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export NDK_HOME="${NDK_HOME:-$ANDROID_HOME/ndk/27.3.13750724}"
# rustup's cargo first (Homebrew's `rust` has no Android std); 1.94 is the toolchain that holds the Android target
# and meets `rust-version` in src-tauri/Cargo.toml.
export RUSTUP_TOOLCHAIN="${RUSTUP_TOOLCHAIN:-1.94}"
export PATH="$HOME/.cargo/bin:$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
