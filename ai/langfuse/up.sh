#!/usr/bin/env bash
# `npm run ai:langfuse:up`: start the local Langfuse (docs/ai/README.md "Langfuse").
# Starts colima when Docker is not running. First run: writes ai/langfuse/.env (gitignored) with random secrets and the
# headless init (org, project, API keys, login); a second checkout of the repo (a worktree) reuses the main checkout's
# .env, because all checkouts share one Langfuse (one compose project, one set of data volumes). Waits until the web UI
# answers.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
env_file="$here/.env"
project=kando-langfuse

if ! docker info >/dev/null 2>&1; then
  if command -v colima >/dev/null 2>&1; then
    echo "Docker is not running: starting colima."
    colima start --cpu 4 --memory 8
  else
    echo "Docker is not running and colima is not installed (brew install colima docker docker-compose)." >&2
    exit 1
  fi
fi

secret() { openssl rand -hex "$1"; }

if [[ ! -f "$env_file" ]]; then
  common="$(git -C "$here" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
  main_env="${common%/.git}/ai/langfuse/.env"
  if [[ -n "$common" && -f "$main_env" ]]; then
    cp "$main_env" "$env_file"
    chmod 600 "$env_file"
    echo "Copied the Langfuse secrets from the main checkout ($main_env)."
  elif docker volume inspect "${project}_postgres_data" >/dev/null 2>&1; then
    echo "Langfuse data exists in Docker (volume ${project}_postgres_data) but no ai/langfuse/.env with its secrets." >&2
    echo "Copy the .env from the checkout that created it, or delete the data: docker compose -p $project down --volumes" >&2
    exit 1
  else
    umask 077
    cat >"$env_file" <<EOF
# Local-only secrets of the Langfuse in ai/langfuse (never commit; written by up.sh on $(date -u +%Y-%m-%d)).
LANGFUSE_PORT=3900
LANGFUSE_INIT_USER_EMAIL=dev@kan-do.local
LANGFUSE_INIT_USER_PASSWORD=$(secret 12)
LANGFUSE_INIT_PROJECT_PUBLIC_KEY=pk-lf-$(secret 16)
LANGFUSE_INIT_PROJECT_SECRET_KEY=sk-lf-$(secret 16)
NEXTAUTH_SECRET=$(secret 32)
SALT=$(secret 32)
ENCRYPTION_KEY=$(secret 32)
POSTGRES_PASSWORD=$(secret 16)
CLICKHOUSE_PASSWORD=$(secret 16)
MINIO_ROOT_PASSWORD=$(secret 16)
REDIS_AUTH=$(secret 16)
EOF
    echo "Wrote $env_file (local secrets and the Langfuse login)."
  fi
fi

docker compose -p "$project" --project-directory "$here" -f "$here/docker-compose.yml" --env-file "$env_file" up -d --wait

port="$(grep -E '^LANGFUSE_PORT=' "$env_file" | cut -d= -f2)"
url="http://localhost:${port}"
for _ in $(seq 1 90); do
  if curl -fsS "$url/api/public/health" >/dev/null 2>&1; then
    email="$(grep -E '^LANGFUSE_INIT_USER_EMAIL=' "$env_file" | cut -d= -f2)"
    echo "Langfuse is up: $url (login $email, password: LANGFUSE_INIT_USER_PASSWORD in ai/langfuse/.env)"
    exit 0
  fi
  sleep 2
done
echo "Langfuse did not answer on $url within 3 minutes; logs: docker compose -p $project logs langfuse-web" >&2
exit 1
