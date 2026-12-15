#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${1:-.env.lightsail}"
if [ ! -f .previous_commit ]; then
  echo "No .previous_commit found; specify commit manually with git checkout <sha>."
  exit 1
fi

PREV="$(cat .previous_commit)"
echo "Rolling back to $PREV..."
git checkout "$PREV"
docker compose --env-file "$ENV_FILE" -f docker-compose.lightsail.yml up -d --build --remove-orphans
./scripts/healthcheck-lightsail.sh
