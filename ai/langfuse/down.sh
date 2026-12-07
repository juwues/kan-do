#!/usr/bin/env bash
# `npm run ai:langfuse:down`: stop the local Langfuse; its data stays in Docker volumes for the next `up`.
# `npm run ai:langfuse:down -- --volumes` also deletes the data (datasets, runs, scores, labels, prompt versions).
# Works from any checkout: all of them share the one compose project.
set -euo pipefail

if ! docker info >/dev/null 2>&1; then
  echo "Docker is not running: nothing to stop."
  exit 0
fi
docker compose -p kando-langfuse down "$@"
