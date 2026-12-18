#!/usr/bin/env bash
set -euo pipefail

check_only=false
case "${1:-}" in
  '') ;;
  --check-only) check_only=true; shift ;;
  *) printf '%s\n' 'Usage: ./scripts/deploy.sh [--check-only]' >&2; exit 2 ;;
esac
if [[ $# -ne 0 ]]; then
  printf '%s\n' 'Usage: ./scripts/deploy.sh [--check-only]' >&2
  exit 2
fi
repo_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir"
fail() { printf 'Release gate failed: %s\n' "$1" >&2; exit 1; }
clean_git() {
  if [[ -n "$(git status --porcelain --untracked-files=all -- . ':(exclude)notes/**')" ]]; then
    fail 'Commit or remove all changes outside notes/ before deploying.'
  fi
}
commit="$(git rev-parse --verify HEAD)"
printf 'Deploying commit: %s\n' "$commit"
clean_git
printf '%s\n' 'PASS: clean Git outside notes/.'
check() {
  local label="$1"
  shift
  local log_file
  log_file="$(mktemp "${TMPDIR:-/tmp}/dispatch-release-check.XXXXXX")"
  if "$@" >"$log_file" 2>&1; then
    rm -f "$log_file"
    printf 'PASS: %s\n' "$label"
  else
    cat "$log_file" >&2
    rm -f "$log_file"
    fail "$label. No files were synced and no SSH connection was made."
  fi
}
check 'Backend typecheck' pnpm typecheck
check 'Backend lint' pnpm lint
check 'Backend and shared test suite' pnpm test
check 'Web typecheck' pnpm --filter @dispatch/web typecheck
check 'Web lint' pnpm --filter @dispatch/web lint
check 'Web test suite' pnpm --filter @dispatch/web test
printf '%s\n' 'Checking committed evaluation summaries...'
if ! pnpm exec tsx src/scripts/release-safety.ts; then
  fail 'Agent safety check. No files were synced and no SSH connection was made.'
fi
clean_git
[[ "$(git rev-parse --verify HEAD)" == "$commit" ]] || fail 'The commit changed during the checks. Run the gate again.'
printf '%s\n' 'PASS: release gate.'
if "$check_only"; then
  printf '%s\n' 'Check-only complete. Stopped before rsync or SSH.'
  exit 0
fi

: "${DEPLOY_HOST:?Set DEPLOY_HOST to the server hostname or IP address}"
if [[ ! "$DEPLOY_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]]; then
  fail 'DEPLOY_HOST must be a hostname or IPv4 address.'
fi
target="noah@${DEPLOY_HOST}"
snapshot_dir="$(mktemp -d "${TMPDIR:-/tmp}/dispatch-release-source.XXXXXX")"
trap 'rm -rf -- "$snapshot_dir"' EXIT
pnpm exec tsx src/scripts/release-archive.ts "$commit" "$snapshot_dir/source.tar"
mkdir "$snapshot_dir/source"
tar -xf "$snapshot_dir/source.tar" -C "$snapshot_dir/source"
# All local gates finish before the first network operation.
ssh "$target" 'test -s /srv/dispatch/.env || { echo "Missing /srv/dispatch/.env; create it with chmod 600 first." >&2; exit 1; }'
rsync -az --delete --safe-links \
  --exclude='.git' \
  --exclude='node_modules' \
  --exclude='.env*' \
  --exclude='REVISION' \
  --exclude='web/.next' \
  --exclude='dist' \
  --exclude='evals/holdout' \
  --exclude='notes' \
  --exclude='coverage' \
  --exclude='.pnpm-store' \
  --exclude='*.log' \
  --exclude='.DS_Store' \
  "$snapshot_dir/source/" "$target:/srv/dispatch/"

ssh "$target" bash -se -- "$commit" <<'REMOTE'
set -euo pipefail
cd /srv/dispatch
test -s .env || { echo 'Missing /srv/dispatch/.env.' >&2; exit 1; }
commit="$1"
[[ "$commit" =~ ^[a-f0-9]{40}$ ]] || { echo 'Invalid release revision.' >&2; exit 1; }
export DISPATCH_VERSION="${commit:0:12}"
docker compose -f compose.prod.yml config --quiet
docker compose -f compose.prod.yml build
docker compose -f compose.prod.yml up -d --force-recreate migrate
docker compose -f compose.prod.yml up -d --wait
# Confirm the running API reports the image revision before recording success.
docker compose -f compose.prod.yml exec -T api node -e \
  'fetch("http://127.0.0.1:4000/api/health").then(async r => { const body = await r.json(); if (!r.ok || body.version !== process.env.DISPATCH_VERSION) process.exit(1); }).catch(() => process.exit(1))'
printf 'commit=%s\ndeployed_at=%s\n' "$commit" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > .REVISION.tmp
mv .REVISION.tmp REVISION
docker compose -f compose.prod.yml ps --all
REMOTE
