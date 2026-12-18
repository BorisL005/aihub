# deploy/

The entire IaC (ARCHITECTURE.md §2), provisioned by KAN-12:

- `cloud-init.yaml` - installs Docker Engine + the Compose plugin on a fresh Hetzner node. Nothing
  else - the deploy key's public half is already in `authorized_keys`.
- `docker-compose.yml` - three services (`app`, `db`, `caddy`); see the file's own header comment
  for the invocation contract (`--project-directory` and why `env_file`/volume paths are prefixed
  `deploy/`).
- `Caddyfile` - reverse proxy + automatic HTTPS for `api.pi-console.org`.
- `.env.example` - documents every key `deploy/.env` must supply on the server. `deploy/.env`
  itself is never committed and the deploy workflow (`.github/workflows/deploy-staging.yml`)
  never syncs or overwrites it.
- `scripts/` - static checks against the files above (`node --test`), run in CI by
  `.github/workflows/deploy-config-test.yml`. Also home to the nightly backup job
  itself (KAN-13): `pg-backup.sh`, `aihub-backup.service`, `aihub-backup.timer`.

## First-time server setup (manual, owner-only)

Before the first deploy workflow run can succeed, the owner must place a `.env` file at
`~/aihub/deploy/.env` on the staging node, populated per `.env.example`. Nothing in cloud-init
or the deploy workflow creates this file - `docker compose` fails at config load without it, and
the workflow deliberately never syncs or touches it (see AC in KAN-12: `deploy/.env` must never
be pushed from CI).

The staging hostname is `api.pi-console.org` - see below, this differs from the
`staging.aihub.dev` placeholder still sitting in `r2-cors.json` and `api/openapi.yaml`.

## Nightly Postgres backup (KAN-13)

`pg-backup.sh` runs inside `aihub-backup.service` (a oneshot systemd unit), fired nightly
by `aihub-backup.timer` (`03:00 UTC`, `Persistent=true` so a run missed while the node was
down still happens on next boot). It `pg_dump -Fc`s the `db` service's database via
`docker compose exec` (never against a published port - `db` has none) and uploads the
result to `s3://$R2_BACKUP_BUCKET/backups/<timestamp>.pgdump` using the same
`R2_ACCESS_KEY_ID`/`R2_SECRET_ACCESS_KEY`/`R2_ENDPOINT` credentials already governing
capture media - a different bucket on the same account, not a new credential.

`.github/workflows/deploy-staging.yml` syncs the script and both unit files and
(re-)installs them (`systemctl daemon-reload && systemctl enable --now
aihub-backup.timer`) on **every** deploy, not only via `cloud-init` at first
provisioning - this is what makes the job actually start running on the node KAN-12
already created, not only on a future fresh one. A failed run shows up as a failed
systemd unit (`systemctl status aihub-backup.service`, `journalctl -u
aihub-backup.service`) - there is no additional alerting (see KAN-13's Out of scope).

**Owner action, once:** create the `R2_BACKUP_BUCKET` bucket in the Cloudflare R2
dashboard (same account as the existing `R2_BUCKET`) and confirm the existing API token
has access to it - same manual, outside-of-code step as the Hetzner snapshot half of
this ticket's backup story. The bucket is private by default (R2's default, same as
every other bucket this project uses) - nothing in this repo requests public access for
it, unlike `r2-cors.json`, which exists only because capture uploads need browser CORS
and this job never touches a browser.

## r2-cors.json

CORS policy for the R2 bucket used by capture uploads (KAN-5, `POST /media/upload-url`'s
presigned PUT). The client uploads image bytes straight to R2 from the browser/Expo-web origin,
so the bucket must allow a cross-origin `PUT` from wherever the client runs; native iOS/Android
builds aren't subject to CORS at all, only the browser-hosted Expo targets are.

`staging.aihub.dev` / `app.aihub.dev` are placeholders - real hostnames aren't provisioned yet
(same gap as `api/openapi.yaml`'s `servers` block). Update both files together once the infra
ticket assigns real domains.

Apply with:

```
aws s3api put-bucket-cors --bucket <bucket> --cors-configuration file://r2-cors.json \
  --endpoint-url "$R2_ENDPOINT"
```
