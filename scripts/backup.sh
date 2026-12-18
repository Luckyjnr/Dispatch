#!/usr/bin/env bash
set -euo pipefail
umask 077

cd /srv/dispatch
backup_dir=/srv/backups/dispatch
mkdir -p "$backup_dir"
# Prevent overlapping cron/manual dumps from replacing each other's daily file.
exec 9>"$backup_dir/.backup.lock"
flock -n 9 || { echo 'Dispatch backup is already running.' >&2; exit 1; }
backup_file="$backup_dir/dispatch-$(date +%F).sql.gz"
tmp_file="$(mktemp "$backup_dir/.dispatch-XXXXXX.sql.gz")"
trap 'rm -f -- "$tmp_file"' EXIT

docker compose -f compose.prod.yml exec -T postgres sh -eu -c \
  'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-acl' \
  | gzip > "$tmp_file"
gzip -t "$tmp_file"
mv -f -- "$tmp_file" "$backup_file"

# ISO dates sort newest first. Retain seven successful daily dumps, not seven days.
backup_list="$(find "$backup_dir" -maxdepth 1 -type f -name 'dispatch-????-??-??.sql.gz' -printf '%f\n' | sort -r)"
mapfile -t backups <<< "$backup_list"
for ((index = 7; index < ${#backups[@]}; index++)); do
  rm -- "$backup_dir/${backups[index]}"
done
printf 'Backup saved: %s\n' "$backup_file"
