#!/usr/bin/env bash
# Runs on the VPS (as root, from cron). Dumps the database and keeps the newest 14 backups.
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)/backups"
mkdir -p "$DIR"
file="$DIR/cadence-$(date +%Y%m%d-%H%M%S).sql.gz"
partial="$file.partial"
trap 'rm -f "$partial"' EXIT

docker exec cadence-db pg_dump -U cadence --no-owner --no-privileges cadence | gzip > "$partial"
mv "$partial" "$file"
trap - EXIT
chmod 600 "$file"
echo "$file"

find "$DIR" -maxdepth 1 -name 'cadence-*.sql.gz' -type f | sort -r | tail -n +15 | xargs -r rm -f
