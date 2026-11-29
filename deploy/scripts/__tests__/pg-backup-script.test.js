'use strict';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SCRIPT_PATH = path.join(__dirname, '..', 'pg-backup.sh');

function readScript() {
  return fs.readFileSync(SCRIPT_PATH, 'utf8');
}

// Round-2 review finding: the textual "is IMAGE_TAG/AWS_DEFAULT_REGION set somewhere
// near this call" checks that originally closed the two Blockers pass even on an
// adversarially-broken version of the fix (the assignment moved to its own line, no
// longer part of the same statement, silently non-exported again). Actually EXECUTING
// the script - with stub `docker`/`aws` on PATH that record what environment reached
// them - proves the real property: that these variables are in the environment of the
// actual child process, the only thing that matters to compose/awscli at runtime.
let capturedEnv;

before(() => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-backup-exec-'));
  const binDir = path.join(tmpDir, 'bin');
  fs.mkdirSync(binDir);
  fs.mkdirSync(path.join(tmpDir, 'deploy'));

  fs.writeFileSync(
    path.join(tmpDir, 'deploy', '.env'),
    [
      'POSTGRES_USER=testuser',
      'POSTGRES_DB=testdb',
      'R2_ACCESS_KEY_ID=test-access-key',
      'R2_SECRET_ACCESS_KEY=test-secret-key',
      'R2_ENDPOINT=https://example.r2.cloudflarestorage.com',
      'R2_BACKUP_BUCKET=test-backup-bucket',
      '',
    ].join('\n')
  );
  // Content is irrelevant - the stub `docker` below never reads this file; only the
  // real `docker compose` binary would, and this test replaces it entirely.
  fs.writeFileSync(path.join(tmpDir, 'deploy', 'docker-compose.yml'), 'services: {}\n');

  const captureFile = path.join(tmpDir, 'capture.txt');
  fs.writeFileSync(
    path.join(binDir, 'docker'),
    `#!/bin/sh\necho "IMAGE_TAG=\${IMAGE_TAG:-}" >> "${captureFile}"\necho "fake-dump-bytes"\n`
  );
  fs.writeFileSync(
    path.join(binDir, 'aws'),
    `#!/bin/sh\necho "AWS_DEFAULT_REGION=\${AWS_DEFAULT_REGION:-}" >> "${captureFile}"\n` +
      `echo "AWS_ACCESS_KEY_ID_SET=\${AWS_ACCESS_KEY_ID:+yes}" >> "${captureFile}"\n`
  );
  fs.chmodSync(path.join(binDir, 'docker'), 0o755);
  fs.chmodSync(path.join(binDir, 'aws'), 0o755);

  try {
    execFileSync('sh', [SCRIPT_PATH], {
      cwd: tmpDir,
      // Deliberately NOT inheriting the test runner's own IMAGE_TAG/AWS_DEFAULT_REGION
      // (there shouldn't be any, but this is the whole point of the test) - only PATH
      // (stub bin dir first) and HOME (some `sh` builtins/aws-cli-adjacent tools expect
      // it to exist) are passed through.
      env: { PATH: `${binDir}:${process.env.PATH}`, HOME: process.env.HOME },
    });
  } finally {
    capturedEnv = fs.existsSync(captureFile) ? fs.readFileSync(captureFile, 'utf8') : '';
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('executed for real (stub docker/aws on PATH): IMAGE_TAG reaches the docker compose exec call, so compose\'s required-variable check cannot fail the job', () => {
  const match = capturedEnv.match(/^IMAGE_TAG=(.*)$/m);
  assert.ok(match, 'the stub docker must have been invoked');
  assert.notEqual(match[1], '', 'IMAGE_TAG must be non-empty in the environment docker compose actually runs with');
});

test('executed for real (stub docker/aws on PATH): AWS_DEFAULT_REGION=auto reaches the aws s3 cp call', () => {
  assert.match(capturedEnv, /^AWS_DEFAULT_REGION=auto$/m);
});

test('executed for real: the R2 access key reaches the aws s3 cp call too (without asserting its value)', () => {
  assert.match(capturedEnv, /^AWS_ACCESS_KEY_ID_SET=yes$/m);
});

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
