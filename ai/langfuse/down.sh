#!/usr/bin/env bash
# `npm run ai:langfuse:down`: stop the local Langfuse; its data stays in Docker volumes for the next `up`.
# `npm run ai:langfuse:down -- --volumes` also deletes the data (datasets, runs, scores, labels, prompt versions).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
env_file="$here/.env"
if [[ ! -f "$env_file" ]]; then
  echo "No ai/langfuse/.env: nothing was started here." >&2
  exit 0
fi
docker compose --project-directory "$here" -f "$here/docker-compose.yml" --env-file "$env_file" down "$@"
