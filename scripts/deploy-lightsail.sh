#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${1:-.env.lightsail}"
if [ ! -f "$ENV_FILE" ]; then
  echo "Missing $ENV_FILE. Copy .env.lightsail.example to .env.lightsail first."
  exit 1
fi

git rev-parse HEAD > .last_deployed_commit || true

docker compose --env-file "$ENV_FILE" -f docker-compose.lightsail.yml up -d --build --remove-orphans
./scripts/healthcheck-lightsail.sh
