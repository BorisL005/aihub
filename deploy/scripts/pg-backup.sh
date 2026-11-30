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
# Independent review finding (Major): the dump file is created via a plain `>` redirect
# into world-readable /tmp with whatever the process umask leaves it at. Force owner-only
# (0600) regardless of the node's default umask - this is a full multi-tenant Postgres
# dump sitting at a predictable path, not a scratch file.
umask 077

# Review finding (Major, acknowledged not restructured): this sources deploy/.env - a
# dotenv file meant for compose's env_file reading, which is more permissive about
# quoting than POSIX shell - as a literal shell script. Every value in that file today
# is a plain token (passwords, URLs, key ids; see .env.example), so this holds in
# practice; it would misbehave on a value containing shell metacharacters. The file is
# hand-edited by the owner only, never externally supplied, so this is a robustness
# footgun to be aware of, not a believed injection vector.
# shellcheck disable=SC1091
. deploy/.env

# Independent review finding (Major/Nit): a CRLF-terminated line in deploy/.env (e.g. an
# owner edit from a Windows-side editor/clipboard) leaves a literal trailing \r inside the
# sourced value - invisible in most viewers, but it rides straight into the S3 key this
# script builds instead of failing loudly. Strip it from every value this script actually
# uses, not only the one line a test happened to exercise.
strip_cr() {
  printf '%s' "$1" | tr -d '\r'
}
POSTGRES_USER=$(strip_cr "$POSTGRES_USER")
POSTGRES_DB=$(strip_cr "$POSTGRES_DB")
R2_ACCESS_KEY_ID=$(strip_cr "$R2_ACCESS_KEY_ID")
R2_SECRET_ACCESS_KEY=$(strip_cr "$R2_SECRET_ACCESS_KEY")
R2_ENDPOINT=$(strip_cr "$R2_ENDPOINT")
R2_BUCKET=$(strip_cr "${R2_BUCKET:-}")
R2_BACKUP_BUCKET=$(strip_cr "$R2_BACKUP_BUCKET")

# Independent review finding (Major): the only guard keeping this job out of the
# capture-media bucket lived in a test over deploy/.env.example, not in the script that
# actually runs - and `set -u` only catches an UNSET R2_BACKUP_BUCKET, not an owner typo
# leaving it blank, which would otherwise reach aws as a bucket-less s3:/// URI. Enforce
# both here, loudly, before anything is dumped.
if [ -z "$R2_BACKUP_BUCKET" ]; then
  echo "pg-backup.sh: R2_BACKUP_BUCKET must not be empty" >&2
  exit 1
fi
if [ "$R2_BACKUP_BUCKET" = "$R2_BUCKET" ]; then
  echo "pg-backup.sh: R2_BACKUP_BUCKET must differ from R2_BUCKET (capture-media bucket)" >&2
  exit 1
fi

TIMESTAMP=$(date -u +%Y%m%dT%H%M%SZ)
DUMP_FILE="/tmp/aihub-backup-${TIMESTAMP}.pgdump"

cleanup() {
  rm -f "$DUMP_FILE"
}
trap cleanup EXIT

# Review finding: docker-compose.yml's `app` service has `image: ${IMAGE_TAG:?...}` -
# compose resolves variable substitution for the whole file on every subcommand that
# loads the project, `exec` included, so without IMAGE_TAG set this aborts before
# pg_dump ever runs (the deploy workflow only ever sets it inline on its own `pull`/`up`
# command line - the compose file's own header says so). `exec` targets an already
# running container by service name and never reads this field, so any non-empty value
# satisfies the check without affecting which container it actually execs into.
IMAGE_TAG="${IMAGE_TAG:-unused-by-exec}" \
  docker compose --project-directory . -f deploy/docker-compose.yml exec -T db \
  pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB" >"$DUMP_FILE"

# AC-S: same access-scoped R2 keys that already govern capture media, exported only for
# this one command's environment - no broader-permission credential, no new credential
# type, only a new destination bucket. AWS_DEFAULT_REGION: R2 has no regions, but awscli
# refuses every S3 call without one resolved (review finding) - "auto" is this repo's own
# existing convention for an R2 call (receipt-eval.yml), not invented here.
AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
  AWS_DEFAULT_REGION=auto \
  aws s3 cp "$DUMP_FILE" "s3://${R2_BACKUP_BUCKET}/backups/${TIMESTAMP}.pgdump" \
  --endpoint-url "$R2_ENDPOINT"
