#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/handover-postgres}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
mkdir -p "$BACKUP_DIR"

pg_dump --format=custom --compress=9 --file="$BACKUP_DIR/handover_${TIMESTAMP}.dump" "$DATABASE_URL"
find "$BACKUP_DIR" -name "handover_*.dump" -mtime +14 -delete
echo "Backup written to $BACKUP_DIR/handover_${TIMESTAMP}.dump"
