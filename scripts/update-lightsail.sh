#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${1:-.env.lightsail}"
git rev-parse HEAD > .previous_commit
git pull --ff-only origin main
docker compose --env-file "$ENV_FILE" -f docker-compose.lightsail.yml up -d --build --remove-orphans
./scripts/healthcheck-lightsail.sh
