#!/bin/sh
# KAN-13: nightly pg_dump of the `db` service's database, uploaded to R2 under a
# `backups/` prefix. Run on the server by aihub-backup.service/.timer (installed by
# .github/workflows/deploy-staging.yml, not cloud-init - see that workflow's comment on
# why), with its working directory at the compose project directory (~/aihub), matching
# the --project-directory contract docker-compose.yml's own header documents.
#
# AC-1: pg_dump runs on whatever schedule the timer fires (nightly).
# AC-S / Notes for dev: pg_dump runs *inside* the db container via `compose exec`, never
# against a published port - db has no `ports:` mapping in docker-compose.yml and this
# script does not need one either.
# AC-3: -Fc is pg_dump's own compressed custom format - no separate compression pass needed.
# AC-2/AC-5: uploaded to the backup-only bucket below (never the capture-media one) under
# backups/<timestamp>.pgdump - a fresh, distinct key every run, so no run ever overwrites a
# previous night's dump.
set -eu

# shellcheck disable=SC1091
. deploy/.env

TIMESTAMP=$(date -u +%Y%m%dT%H%M%SZ)
DUMP_FILE="/tmp/aihub-backup-${TIMESTAMP}.pgdump"

cleanup() {
  rm -f "$DUMP_FILE"
}
trap cleanup EXIT

docker compose --project-directory . -f deploy/docker-compose.yml exec -T db \
  pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB" >"$DUMP_FILE"

# AC-S: same access-scoped R2 keys that already govern capture media, exported only for
# this one command's environment - no broader-permission credential, no new credential
# type, only a new destination bucket.
AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
  aws s3 cp "$DUMP_FILE" "s3://${R2_BACKUP_BUCKET}/backups/${TIMESTAMP}.pgdump" \
  --endpoint-url "$R2_ENDPOINT"
