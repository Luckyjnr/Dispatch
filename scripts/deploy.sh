#!/usr/bin/env bash
set -euo pipefail

: "${DEPLOY_HOST:?Set DEPLOY_HOST to the server hostname or IP address}"
# Keep the host a hostname/IP, never SSH options, a user, or a shell expression.
if [[ ! "$DEPLOY_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]]; then
  printf '%s\n' 'DEPLOY_HOST must be a hostname or IPv4 address.' >&2
  exit 1
fi
repo_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
target="noah@${DEPLOY_HOST}"

# Fail before syncing/building if first-time server configuration is missing.
ssh "$target" 'test -s /srv/dispatch/.env || { echo "Missing /srv/dispatch/.env; create it with chmod 600 first." >&2; exit 1; }'
rsync -az --delete --safe-links \
  --exclude='.git' \
  --exclude='node_modules' \
  --exclude='.env*' \
  --exclude='web/.next' \
  --exclude='dist' \
  --exclude='evals/holdout' \
  --exclude='notes' \
  --exclude='coverage' \
  --exclude='.pnpm-store' \
  --exclude='*.log' \
  --exclude='.DS_Store' \
  "$repo_dir/" "$target:/srv/dispatch/"

ssh "$target" 'bash -se' <<'REMOTE'
set -euo pipefail
cd /srv/dispatch
test -s .env || { echo 'Missing /srv/dispatch/.env.' >&2; exit 1; }
docker compose -f compose.prod.yml config --quiet
docker compose -f compose.prod.yml build
# Force the one-shot migration to run on every deploy, even if its image is unchanged.
docker compose -f compose.prod.yml up -d --force-recreate migrate
docker compose -f compose.prod.yml up -d
docker compose -f compose.prod.yml ps --all
REMOTE
