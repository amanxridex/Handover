#!/usr/bin/env bash
set -euo pipefail

echo "Checking Docker container status..."
docker compose -f docker-compose.lightsail.yml ps

echo "Checking rtc-server /health..."
curl -fsS http://127.0.0.1:4000/health
echo ""

echo "Checking rtc-server /metrics..."
curl -fsS http://127.0.0.1:4000/metrics | head -n 10

echo "Checking system memory & swap..."
free -h
