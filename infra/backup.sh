#!/usr/bin/env bash
# Nightly logical backup. Cron example (server):  15 2 * * * cd /opt/app && ./infra/backup.sh >> /var/log/app-backup.log 2>&1
# Keeps 14 days locally. Copy $BACKUP_DIR off-host (rclone/S3) for real disaster recovery.
set -euo pipefail
cd "$(dirname "$0")/.."
BACKUP_DIR="${BACKUP_DIR:-./backups}"; KEEP_DAYS="${KEEP_DAYS:-14}"
COMPOSE="${COMPOSE:-docker compose -f docker-compose.prod.yml --env-file .env.prod}"
mkdir -p "$BACKUP_DIR"
f="$BACKUP_DIR/app-$(date -u +%Y%m%dT%H%M%SZ).dump"
$COMPOSE exec -T postgres pg_dump -U app -d app -Fc > "$f"
[ -s "$f" ] || { echo "backup is empty" >&2; rm -f "$f"; exit 1; }
find "$BACKUP_DIR" -name 'app-*.dump' -mtime +"$KEEP_DAYS" -delete
echo "backup ok: $f ($(du -h "$f" | cut -f1))"
