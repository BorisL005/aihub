'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SCRIPT_PATH = path.join(__dirname, '..', 'pg-backup.sh');

function readScript() {
  return fs.readFileSync(SCRIPT_PATH, 'utf8');
}

test('AC-1: the script exists and fails fast on any error (set -eu)', () => {
  const script = readScript();
  assert.match(script, /^#!\/bin\/sh/);
  assert.match(script, /^set -eu\s*$/m);
});

test('AC-S: pg_dump runs inside the db container via `compose exec`, never against a published port', () => {
  const script = readScript();
  assert.match(script, /docker compose --project-directory \. -f deploy\/docker-compose\.yml exec -T db/);
  assert.doesNotMatch(script, /psql\s+-h|pg_dump\s+-h|PGHOST=/, 'must not connect to db by host/port');
});

// AC-1/AC-3/AC-5 (review finding - a real bug this closes): docker-compose.yml's app
// service has `image: ${IMAGE_TAG:?...}`, which compose resolves on EVERY subcommand
// that loads the project, `exec` included - without IMAGE_TAG set, the whole invocation
// aborts before pg_dump ever runs, and no prior version of this test would have caught
// that (it only checked the exec command's own text, never what reaches it set to run).
test('the docker compose invocation sets IMAGE_TAG itself, so `exec`\'s required-variable check cannot fail the job', () => {
  const script = readScript();
  assert.match(
    script,
    /IMAGE_TAG=.*\n\s*docker compose --project-directory/,
    'IMAGE_TAG must be set (to any value - exec never reads it) on the same shell statement as the docker compose call'
  );
});

// AC-2 (review finding - a real bug this closes): awscli refuses every S3 call without
// a resolved region. R2 has no regions, but AWS_DEFAULT_REGION must still be set to
// something - "auto" is this repo's own existing convention for an R2 call
// (.github/workflows/receipt-eval.yml), not invented here.
test('the R2 upload sets AWS_DEFAULT_REGION, which awscli requires even though R2 has no regions', () => {
  const script = readScript();
  assert.ok(script.includes('aws s3 cp'), 'must find the aws s3 cp invocation');
  // Must be set on one of the (line-continued) statement's own preceding lines, not
  // just present somewhere unrelated in the file.
  const precedingLines = script.slice(0, script.indexOf('aws s3 cp')).split('\n').slice(-5).join('\n');
  assert.match(precedingLines, /AWS_DEFAULT_REGION=auto/);
});

test('AC-3: pg_dump uses the compressed custom format (-Fc), no separate gzip step needed', () => {
  const script = readScript();
  assert.match(script, /pg_dump\s+-Fc\b/);
  assert.doesNotMatch(script, /\bgzip\b/, 'should not need a separate compression step on top of -Fc');
});

test('AC-2: uploads to R2_BACKUP_BUCKET, never the capture-media bucket, under a backups/ prefix', () => {
  const script = readScript();
  assert.match(script, /s3:\/\/\$\{?R2_BACKUP_BUCKET\}?\/backups\//);
  assert.doesNotMatch(script, /\$\{?R2_BUCKET\}?/, 'must never write into the capture-media bucket variable');
});

test('AC-5: the uploaded object key includes a timestamp, so consecutive runs never collide', () => {
  const script = readScript();
  assert.match(script, /TIMESTAMP=\$\(date -u \+%Y%m%dT%H%M%SZ\)/);
  assert.match(script, /backups\/\$\{TIMESTAMP\}\.pgdump/);
});

test('AC-S: reuses the existing R2 credentials - no new credential variable introduced', () => {
  const script = readScript();
  assert.match(script, /\$R2_ACCESS_KEY_ID/);
  assert.match(script, /\$R2_SECRET_ACCESS_KEY/);
  assert.match(script, /\$R2_ENDPOINT/);
  // Only R2_BACKUP_BUCKET is new (per the ticket); every other R2_* reference must be
  // one of the three existing credential vars or the new bucket var - nothing else.
  const r2Vars = new Set([...script.matchAll(/\bR2_[A-Z_]+\b/g)].map((m) => m[0]));
  assert.deepEqual(
    [...r2Vars].sort(),
    ['R2_ACCESS_KEY_ID', 'R2_BACKUP_BUCKET', 'R2_ENDPOINT', 'R2_SECRET_ACCESS_KEY'].sort()
  );
});

test('the temp dump file is removed after upload, success or failure (trap on EXIT)', () => {
  const script = readScript();
  assert.match(script, /trap\s+cleanup\s+EXIT/);
  assert.match(script, /rm -f "\$DUMP_FILE"/);
});

test('no secret is echoed or logged in plaintext', () => {
  const script = readScript();
  assert.doesNotMatch(script, /echo\s+.*\$R2_(ACCESS_KEY_ID|SECRET_ACCESS_KEY)/i);
  assert.doesNotMatch(script, /echo\s+.*\$POSTGRES_PASSWORD/i);
});
