#!/usr/bin/env bash
# Builds the image locally and ships it to the VPS over SSH (no registry, no GitHub access needed on the VPS).
# Usage: ./scripts/deploy-vps.sh            (uses the SSH host alias "vps")
#        VPS_HOST=myhost ./scripts/deploy-vps.sh
set -euo pipefail

HOST="${VPS_HOST:-vps}"
REMOTE_DIR="cadence"
cd "$(dirname "$0")/.."

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Warning: uncommitted changes are included in this build." >&2
fi
TAG="$(git rev-parse --short HEAD)-$(date +%Y%m%d%H%M%S)"

echo "Building cadence-app:$TAG ..."
docker build -q -t "cadence-app:$TAG" . >/dev/null

echo "Copying image to $HOST ..."
docker save "cadence-app:$TAG" | gzip | ssh "$HOST" 'gunzip | sudo docker load' >/dev/null

ssh "$HOST" "mkdir -p ~/$REMOTE_DIR"
scp -q deploy/vps/run.sh deploy/vps/backup.sh "$HOST:$REMOTE_DIR/"
ssh "$HOST" "chmod 700 ~/$REMOTE_DIR/run.sh ~/$REMOTE_DIR/backup.sh && sudo ~/$REMOTE_DIR/run.sh $TAG"

docker image rm "cadence-app:$TAG" >/dev/null 2>&1 || true
echo "Deployed cadence-app:$TAG to $HOST"
