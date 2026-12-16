#!/usr/bin/env bash
set -euo pipefail

# One-shot migration: imports public schema, functions & data from SUPABASE_DATABASE_URL
# into the self-hosted PostgreSQL 16 container on AWS Lightsail, switches DATABASE_URL local,
# and rebuilds the full Handover stack (Postgres + Redis + Coturn + rtc-server + Nginx).

ENV_FILE="${1:-.env.lightsail}"
if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: $ENV_FILE not found."
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

if [ -z "${SUPABASE_DATABASE_URL:-}" ]; then
  echo "ERROR: SUPABASE_DATABASE_URL is empty in $ENV_FILE"
  exit 1
fi

DOCKER_CMD="docker"
if ! docker info >/dev/null 2>&1; then
  DOCKER_CMD="sudo docker"
fi

if [ -z "${POSTGRES_PASSWORD:-}" ]; then
  POSTGRES_PASSWORD="$(openssl rand -hex 20)"
  {
    echo "POSTGRES_DB=${POSTGRES_DB:-handover}"
    echo "POSTGRES_USER=${POSTGRES_USER:-handover}"
    echo "POSTGRES_PASSWORD=${POSTGRES_PASSWORD}"
  } >> "$ENV_FILE"
fi

PG_DB="${POSTGRES_DB:-handover}"
PG_USER="${POSTGRES_USER:-handover}"
export POSTGRES_DB="$PG_DB" POSTGRES_USER="$PG_USER" POSTGRES_PASSWORD
LOCAL_DB_URL="postgres://${PG_USER}:${POSTGRES_PASSWORD}@127.0.0.1:5432/${PG_DB}"

echo "[1/5] Starting local PostgreSQL 17 & Redis containers..."
$DOCKER_CMD compose --env-file "$ENV_FILE" -f docker-compose.lightsail.yml up -d postgres redis

echo "[2/5] Waiting for local PostgreSQL readiness..."
for i in $(seq 1 30); do
  if $DOCKER_CMD exec "$( $DOCKER_CMD compose --env-file "$ENV_FILE" -f docker-compose.lightsail.yml ps -q postgres )" pg_isready -h 127.0.0.1 -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

PG_CID="$($DOCKER_CMD compose --env-file "$ENV_FILE" -f docker-compose.lightsail.yml ps -q postgres)"

echo "[3/5] Preparing schemas, extensions & role stubs in local Postgres..."
$DOCKER_CMD exec -i "$PG_CID" psql -h 127.0.0.1 -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 <<'SQL'
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY);
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'authenticated'::text $$;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA extensions;
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres SUPERUSER LOGIN; END IF;
END $$;
SQL

echo "[4/5] Dumping public schema + functions + data from Supabase and loading into AWS Postgres..."
DUMP_FILE="/tmp/handover_supabase_public.sql"
rm -f "$DUMP_FILE"
$DOCKER_CMD run --rm --network host postgres:17-alpine \
  pg_dump --no-owner --no-privileges --schema=public "$SUPABASE_DATABASE_URL" > "$DUMP_FILE"

# Strip Supabase-specific schema/auth FKs and extension comments so local Postgres 17 loads cleanly
python3 -c '
import re, sys
p = sys.argv[1]
s = open(p, encoding="utf-8").read()
s = re.sub(r"^(CREATE|DROP) SCHEMA (IF EXISTS )?public( CASCADE)?;\n", "", s, flags=re.M)
s = re.sub(r"^COMMENT ON EXTENSION [^\n]+;\n", "", s, flags=re.M)
s = re.sub(r"ALTER TABLE ONLY [^\n]+\n\s+ADD CONSTRAINT [^\n]+REFERENCES auth\.users\([^)]+\)[^;]*;\n?", "", s)
open(p, "w", encoding="utf-8").write(s)
' "$DUMP_FILE"

$DOCKER_CMD exec -i "$PG_CID" psql -h 127.0.0.1 -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 < "$DUMP_FILE"
rm -f "$DUMP_FILE"

echo "[5/5] Switching DATABASE_URL in $ENV_FILE to local AWS Postgres & rebuilding stack..."
if grep -q '^DATABASE_URL=' "$ENV_FILE"; then
  sed -i "s|^DATABASE_URL=.*|DATABASE_URL=${LOCAL_DB_URL}|" "$ENV_FILE"
else
  echo "DATABASE_URL=${LOCAL_DB_URL}" >> "$ENV_FILE"
fi

if grep -q '^ALLOWED_WS_ORIGINS=' "$ENV_FILE" && ! grep -q 'rtc.playstax.xyz' "$ENV_FILE"; then
  sed -i 's|^ALLOWED_WS_ORIGINS=\(.*\)|ALLOWED_WS_ORIGINS=\1,https://rtc.playstax.xyz|' "$ENV_FILE"
fi

$DOCKER_CMD compose --env-file "$ENV_FILE" -f docker-compose.lightsail.yml up -d --build --remove-orphans
./scripts/healthcheck-lightsail.sh
echo "Migration complete: Handover is now running 100% on local AWS PostgreSQL 16!"
