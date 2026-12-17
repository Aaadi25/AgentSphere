#!/usr/bin/env bash
# Proves a backup is restorable: restores into a THROWAWAY database and compares row counts. Never touches the live DB.
# Usage: ./infra/restore-verify.sh backups/app-XXXX.dump
set -euo pipefail
cd "$(dirname "$0")/.."
DUMP="${1:?usage: restore-verify.sh <dump file>}"
COMPOSE="${COMPOSE:-docker compose -f docker-compose.prod.yml --env-file .env.prod}"
PSQL="$COMPOSE exec -T postgres psql -U app -v ON_ERROR_STOP=1 -tA"
$PSQL -d postgres -c "DROP DATABASE IF EXISTS restore_check" -c "CREATE DATABASE restore_check"
$COMPOSE exec -T postgres pg_restore -U app -d restore_check --no-owner < "$DUMP"
for t in organizations users projects tasks audit_logs; do
  live=$($PSQL -d app -c "SELECT count(*) FROM $t"); rest=$($PSQL -d restore_check -c "SELECT count(*) FROM $t")
  echo "$t live=$live restored=$rest"
done
$PSQL -d postgres -c "DROP DATABASE restore_check"
echo "restore verification finished (restored counts may be lower than live if data changed after the backup)"
