#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
FILENAME="${BACKUP_DIR}/digitace_crm_${TIMESTAMP}.sql.gz"

mkdir -p "$BACKUP_DIR"

docker exec digitace_crm_db pg_dump \
  -U "${SQL_ADMIN_USER:-digitace_admin}" \
  -d "${SQL_DB_NAME:-digitace_crm}" | gzip > "$FILENAME"

find "$BACKUP_DIR" -name "digitace_crm_*.sql.gz" -mtime +"$RETENTION_DAYS" -delete

echo "Backup completed: $FILENAME"
