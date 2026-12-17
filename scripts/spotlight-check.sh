#!/usr/bin/env bash
# Proves whether a folder is kept out of the Spotlight index (#1311). Writes a sentinel file with a unique name into
# <dir> and a control file into a sibling folder without a marker, then polls `mdfind -onlyin` for both:
#   excluded  the control was indexed, the sentinel was not   (exit 0)
#   indexed   the sentinel was found: the folder is indexed   (exit 1)
#   unknown   the control was not indexed in time: Spotlight is behind, no verdict (exit 2)
# Run it on a folder you expect to be excluded (a `*.noindex` folder; a `.metadata_never_index` marker is not honoured: `indexed`). Removes its files on every exit path.
#   bash scripts/spotlight-check.sh <dir> [--wait <seconds>]      default wait 300 (an idle mds needs a few seconds)
set -euo pipefail
DIR="${1:-}"
[ -d "$DIR" ] || { echo "spotlight-check: usage: spotlight-check.sh <existing dir> [--wait <seconds>]" >&2; exit 64; }
WAIT=300
if [ "${2:-}" = "--wait" ]; then WAIT="${3:?--wait needs seconds}"; fi
DIR=$(cd "$DIR" && pwd)
ID="kdspot$$$(date +%s)"
CONTROL_DIR="$DIR.spotlight-control"
SENTINEL="$DIR/${ID}sentinel.txt"
CONTROL="$CONTROL_DIR/${ID}control.txt"
cleanup() {
  rm -f "$SENTINEL" "$CONTROL"
  rmdir "$CONTROL_DIR" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM
mkdir -p "$CONTROL_DIR"
echo "spotlight check" >"$SENTINEL"
echo "spotlight check" >"$CONTROL"
found() { [ -n "$(mdfind -onlyin "$1" -name "$2" 2>/dev/null)" ]; }
end=$((SECONDS + WAIT))
while [ "$SECONDS" -lt "$end" ]; do
  if found "$DIR" "${ID}sentinel"; then
    echo "indexed: the sentinel in $DIR was found, the folder is not excluded"
    exit 1
  fi
  if found "$CONTROL_DIR" "${ID}control"; then
    sleep 20 # the sentinel was written first; give it the same time to show up
    if found "$DIR" "${ID}sentinel"; then
      echo "indexed: the sentinel in $DIR was found, the folder is not excluded"
      exit 1
    fi
    echo "excluded: the control beside $DIR was indexed, the sentinel inside it was not"
    exit 0
  fi
  sleep 5
done
# awk reads all of ps's output (an early `exit` would send ps a SIGPIPE and `pipefail` would end the script with 141, #1345); a failing ps only drops the hint
busy=$(ps -A -o %cpu=,comm= 2>/dev/null | awk '/mds_stores/ && $1 > 50 && !hit {print $1; hit = 1}') || busy=""
echo "unknown: the control file was not indexed within ${WAIT} s, Spotlight is behind (no verdict)${busy:+; mds_stores runs at ${busy}% CPU, rerun when it is idle}"
exit 2
