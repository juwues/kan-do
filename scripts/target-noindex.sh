#!/usr/bin/env bash
# Keeps cargo's desktop output out of the Spotlight index (#1315): makes `src-tauri/target` a symlink to
# `src-tauri/target.noindex` (Spotlight skips `*.noindex` folders, #1311; the mobile builds already write there). Every
# reader of `src-tauri/target/...` (release scripts, docs, `tauri dev`) keeps its path. Idempotent, never deletes a
# build: an existing real `target` is renamed to `target.noindex`. Runs from `postinstall` (macOS only, never in CI).
#   bash scripts/target-noindex.sh [<src-tauri dir>]     default: src-tauri next to this script's repo
# Always exits 0 (a warning must not fail `npm install`). TARGET_NOINDEX_ANY_OS=1 skips the macOS and CI guard (tests).
set -uo pipefail
if [ -z "${TARGET_NOINDEX_ANY_OS:-}" ] && { [ "$(uname)" != "Darwin" ] || [ -n "${CI:-}" ]; }; then exit 0; fi
DIR="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/src-tauri}"
[ -d "$DIR" ] || { echo "target-noindex: no such folder: $DIR" >&2; exit 0; }
LINK="$DIR/target"
REAL="$DIR/target.noindex"
FIX="rm -rf src-tauri/target && npm run target:noindex"
warn() { echo "target-noindex: $1" >&2; exit 0; }

if [ -L "$LINK" ]; then
  [ "$(readlink "$LINK")" = "target.noindex" ] || warn "src-tauri/target is a symlink to $(readlink "$LINK"), left as is (Spotlight indexes that folder unless it is a *.noindex folder)"
  mkdir -p "$REAL"
  exit 0
fi
if [ -e "$LINK" ] && [ ! -d "$LINK" ]; then warn "src-tauri/target is not a folder, left as is"; fi
if [ -d "$LINK" ]; then
  if rmdir "$LINK" 2>/dev/null; then : # empty: nothing to keep
  elif [ ! -e "$REAL" ]; then
    mv "$LINK" "$REAL" || warn "could not rename src-tauri/target to target.noindex, left as is"
    echo "target-noindex: moved src-tauri/target to src-tauri/target.noindex (the build cache is kept)"
  else
    warn "src-tauri/target and src-tauri/target.noindex both exist, left as is: keep one cache and run '$FIX'"
  fi
fi
mkdir -p "$REAL"
ln -s target.noindex "$LINK" || warn "could not link src-tauri/target"
