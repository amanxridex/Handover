#!/usr/bin/env bash
set -euo pipefail

echo "Checking Docker container status..."
ENV_ARGS=()
if [ -f ".env.lightsail" ]; then
  ENV_ARGS=(--env-file .env.lightsail)
fi
DOCKER_CMD="docker"
if ! docker info >/dev/null 2>&1; then
  DOCKER_CMD="sudo docker"
fi
$DOCKER_CMD compose "${ENV_ARGS[@]}" -f docker-compose.lightsail.yml ps

echo "Checking rtc-server /health..."
curl --retry 10 --retry-connrefused --retry-delay 2 -fsS http://127.0.0.1:4000/health
echo ""

echo "Checking rtc-server /metrics..."
curl -fsS http://127.0.0.1:4000/metrics | head -n 10

echo "Checking system memory & swap..."
free -h
