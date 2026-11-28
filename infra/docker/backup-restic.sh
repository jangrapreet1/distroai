#!/bin/bash
# ─────────────────────────────────────────────────────────
# DistroAI — Automated Encrypted Off-Site Backup (Restic + Backblaze B2)
# Backs up PostgreSQL (pg_dump) + uploaded PDFs/images/documents volume.
#
# Recommended crontab (every 12 hours at 02:00 & 14:00):
#   0 2,14 * * * /home/distroai/app/infra/docker/backup-restic.sh >> /var/log/distroai-backup.log 2>&1
# Monthly integrity check (1st of each month at 04:00):
#   0 4 1 * * /home/distroai/app/infra/docker/backup-restic.sh --verify >> /var/log/distroai-backup.log 2>&1
# ─────────────────────────────────────────────────────────
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${SCRIPT_DIR}/.env.production"

if [ ! -f "$ENV_FILE" ]; then
    echo "❌ Missing ${ENV_FILE}"
    exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

: "${RESTIC_REPOSITORY:?Set RESTIC_REPOSITORY in .env.production (e.g. s3:https://s3.us-west-004.backblazeb2.com/your-bucket/restic)}"
: "${RESTIC_PASSWORD:?Set RESTIC_PASSWORD in .env.production}"
: "${AWS_ACCESS_KEY_ID_B2:?Set AWS_ACCESS_KEY_ID_B2 in .env.production}"
: "${AWS_SECRET_ACCESS_KEY_B2:?Set AWS_SECRET_ACCESS_KEY_B2 in .env.production}"

export AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID_B2}"
export AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY_B2}"
export RESTIC_REPOSITORY
export RESTIC_PASSWORD

if [ "${1:-}" = "--verify" ]; then
    echo "🔍 Verifying Restic repository integrity (read-data-subset=10%)..."
    restic check --read-data-subset=10%
    restic snapshots --latest 5
    echo "✅ Restic integrity verification passed."
    exit 0
fi

TMP_DIR="$(mktemp -d /tmp/distroai-backup.XXXXXX)"
trap 'rm -rf "$TMP_DIR"' EXIT

PG_USER="${POSTGRES_USER:-distroai}"
PG_DB="${POSTGRES_DB:-distroai}"

echo "🐘 Dumping PostgreSQL database (${PG_DB})..."
docker exec distroai_postgres pg_dump -U "$PG_USER" -Fc "$PG_DB" > "${TMP_DIR}/postgres.dump"

UPLOADS_PATH="$(docker volume inspect --format '{{ .Mountpoint }}' docker_uploads_data 2>/dev/null || \
                docker volume inspect --format '{{ .Mountpoint }}' uploads_data 2>/dev/null || echo "")"

BACKUP_TARGETS=("${TMP_DIR}/postgres.dump")
if [ -n "$UPLOADS_PATH" ] && [ -d "$UPLOADS_PATH" ]; then
    BACKUP_TARGETS+=("$UPLOADS_PATH")
else
    echo "ℹ️  Uploads volume not mounted yet; backing up PostgreSQL dump only."
fi

# Initialize repository if this is the first run
if ! restic snapshots >/dev/null 2>&1; then
    echo "🔐 Initializing encrypted Restic repository..."
    restic init
fi

echo "☁️  Pushing encrypted incremental snapshot to Backblaze B2..."
restic backup --tag distroai "${BACKUP_TARGETS[@]}"

echo "🧹 Applying retention policy (7 daily, 4 weekly, 3 monthly)..."
restic forget \
    --tag distroai \
    --keep-daily 7 \
    --keep-weekly 4 \
    --keep-monthly 3 \
    --prune

echo "✅ Backup completed successfully at $(date -u +%Y-%m-%dT%H:%M:%SZ)"
