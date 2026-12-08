#!/bin/sh
set -eu
# Encode credentials without printing them. Compose supplies the service hostname.
if [ -n "${POSTGRES_HOST:-}" ]; then
  DATABASE_URL="$(node --input-type=module -e 'const e=process.env; process.stdout.write(`postgresql://${encodeURIComponent(e.POSTGRES_USER)}:${encodeURIComponent(e.POSTGRES_PASSWORD)}@${e.POSTGRES_HOST}:5432/${encodeURIComponent(e.POSTGRES_DB)}`)')"
  TEST_DATABASE_URL="$(node --input-type=module -e 'const e=process.env; process.stdout.write(`postgresql://${encodeURIComponent(e.POSTGRES_USER)}:${encodeURIComponent(e.POSTGRES_PASSWORD)}@${e.POSTGRES_HOST}:5432/dispatch_test`)')"
  export DATABASE_URL TEST_DATABASE_URL
fi
exec "$@"
