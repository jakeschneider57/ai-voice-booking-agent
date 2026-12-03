#!/usr/bin/env bash
# Daily app-level backup: Postgres dump + n8n data volume, 14-day retention.
# Runs from cron at 03:00, on top of the VPS provider's daily snapshots:
#   0 3 * * * /opt/n8n/backup.sh >> /var/log/n8n-backup.log 2>&1
set -euo pipefail

COMPOSE_DIR=/opt/n8n
BACKUP_DIR=/var/backups/n8n
RETENTION_DAYS=14
STAMP=$(date +%F_%H%M)

umask 077                       # dumps contain credentials and workflow data
mkdir -p "$BACKUP_DIR"
chmod 0700 "$BACKUP_DIR"

cd "$COMPOSE_DIR"
set -a; source .env; set +a

# 1. Database
docker compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d n8n \
  | gzip > "$BACKUP_DIR/n8n-db_$STAMP.sql.gz"

# 2. n8n data volume (includes the encryption key config)
docker run --rm \
  -v n8n_n8n_data:/data:ro \
  -v "$BACKUP_DIR":/backup \
  alpine tar czf "/backup/n8n-data_$STAMP.tar.gz" -C /data .

# 3. Retention
find "$BACKUP_DIR" -type f -name 'n8n-*' -mtime +"$RETENTION_DAYS" -delete

echo "$(date -Is) backup ok: $STAMP"
