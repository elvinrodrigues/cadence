#!/usr/bin/env bash
# Runs on the VPS (as root via sudo). Starts or updates Cadence's two containers.
# Usage: sudo ./run.sh <image-tag>
# Expects in the same directory: db.env (POSTGRES_PASSWORD=...) and app.env (app settings), both mode 600.
set -euo pipefail

TAG="${1:?usage: run.sh <image-tag>}"
DIR="$(cd "$(dirname "$0")" && pwd)"
NET=cadence

docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null
docker volume inspect cadence_pgdata >/dev/null 2>&1 || docker volume create cadence_pgdata >/dev/null

# Database: only reachable from the cadence network, never published on the host.
if ! docker ps -a --format '{{.Names}}' | grep -qx cadence-db; then
  docker run -d --name cadence-db --network "$NET" --restart unless-stopped \
    --memory 256m \
    --env-file "$DIR/db.env" -e POSTGRES_USER=cadence -e POSTGRES_DB=cadence \
    -v cadence_pgdata:/var/lib/postgresql/data \
    --health-cmd 'pg_isready -U cadence -d cadence' --health-interval 5s --health-retries 10 \
    postgres:16-alpine >/dev/null
fi
docker start cadence-db >/dev/null

for _ in $(seq 1 30); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' cadence-db)" = healthy ] && break
  sleep 2
done

# App: replaced on every deploy; listens on localhost only, Caddy terminates HTTPS in front of it.
docker rm -f cadence-app >/dev/null 2>&1 || true
docker run -d --name cadence-app --network "$NET" --restart unless-stopped \
  --memory 128m \
  --env-file "$DIR/app.env" \
  -p 127.0.0.1:8080:8080 \
  "cadence-app:$TAG" >/dev/null

for _ in $(seq 1 30); do
  if wget -qO- http://127.0.0.1:8080/healthz >/dev/null 2>&1 || curl -fs http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
    echo "cadence-app:$TAG is healthy"
    # Keep the current and previous image for rollback; remove older ones.
    docker images cadence-app --format '{{.Tag}}' | grep -vx "$TAG" | tail -n +2 | xargs -r -I{} docker rmi "cadence-app:{}" >/dev/null 2>&1 || true
    exit 0
  fi
  sleep 2
done

echo "cadence-app did not become healthy; last logs:" >&2
docker logs --tail 30 cadence-app >&2
exit 1
