#!/usr/bin/env bash
set -euo pipefail

if [ -z "${DATABASE_URL:-}" ]; then
  echo "Error: DATABASE_URL environment variable is required." >&2
  exit 1
fi

mkdir -p backups
timestamp=$(date +"%Y%m%d-%H%M%S")
backup_file="backups/cadence-${timestamp}.sql.gz"
partial_file="${backup_file}.partial"

trap 'rm -f "$partial_file"' EXIT

if command -v pg_dump >/dev/null 2>&1; then
  pg_dump --no-owner --no-privileges "$DATABASE_URL" | gzip > "$partial_file"
else
  docker run --rm --network host postgres:16-alpine pg_dump --no-owner --no-privileges "$DATABASE_URL" | gzip > "$partial_file"
fi

mv "$partial_file" "$backup_file"
trap - EXIT

echo "$backup_file"

# Keep only the newest 14 files in backups/
find backups -maxdepth 1 -name "cadence-*.sql.gz" -type f | sort -r | tail -n +15 | while IFS= read -r old_file; do
  [ -n "$old_file" ] && rm -f "$old_file"
done
