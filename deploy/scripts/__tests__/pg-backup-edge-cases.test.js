'use strict';

// QA (KAN-13, PR #17): additional execution-based edge cases on top of
// pg-backup-script.test.js's own mutation coverage (already adversarially
// verified across 3 review rounds). These probe scenarios none of the
// existing tests exercise: a second missing credential var, malformed
// deploy/.env content (embedded space, empty value, CRLF), and same-second
// concurrent invocations. All run the real script (`sh pg-backup.sh`)
// against stub `docker`/`aws`/`date` binaries - never asserted by reading
// the script's text.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SCRIPT_PATH = path.join(__dirname, '..', 'pg-backup.sh');

function makeFixture(envLines) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-backup-edge-'));
  const binDir = path.join(tmpDir, 'bin');
  fs.mkdirSync(binDir);
  fs.mkdirSync(path.join(tmpDir, 'deploy'));
  fs.writeFileSync(path.join(tmpDir, 'deploy', '.env'), envLines.join('\n'));
  fs.writeFileSync(path.join(tmpDir, 'deploy', 'docker-compose.yml'), 'services: {}\n');

  const captureFile = path.join(tmpDir, 'capture.txt');
  // docker stub: emits fixed dump bytes on stdout (the real script captures
  // this via its own `>"$DUMP_FILE"` redirect - the stub never needs to know
  // the path).
  fs.writeFileSync(
    path.join(binDir, 'docker'),
    `#!/bin/sh\nprintf 'fake-dump-bytes'\n`
  );
  // aws stub: records exactly the argv it was invoked with, so a malformed
  // bucket/endpoint value is visible in the capture rather than papered over.
  fs.writeFileSync(
    path.join(binDir, 'aws'),
    `#!/bin/sh\nprintf 'AWS_ARGS:' >> "${captureFile}"\nfor a in "$@"; do printf '[%s]' "$a" >> "${captureFile}"; done\nprintf '\\n' >> "${captureFile}"\n`
  );
  fs.chmodSync(path.join(binDir, 'docker'), 0o755);
  fs.chmodSync(path.join(binDir, 'aws'), 0o755);

  return { tmpDir, binDir, captureFile };
}

function runScript(tmpDir, binDir, extraEnv) {
  return execFileSync('sh', [SCRIPT_PATH], {
    cwd: tmpDir,
    env: { PATH: `${binDir}:${process.env.PATH}`, HOME: process.env.HOME, ...extraEnv },
  });
}

test('edge: R2_ENDPOINT missing (R2_BACKUP_BUCKET present) - fails fast, aws is never actually invoked', () => {
  const { tmpDir, binDir, captureFile } = makeFixture([
    'POSTGRES_USER=testuser',
    'POSTGRES_DB=testdb',
    'R2_ACCESS_KEY_ID=test-access-key',
    'R2_SECRET_ACCESS_KEY=test-secret-key',
    'R2_BACKUP_BUCKET=test-backup-bucket',
    // R2_ENDPOINT deliberately absent
    '',
  ]);
  try {
    assert.throws(() => runScript(tmpDir, binDir, {}), /./, 'script must exit non-zero, not silently succeed');
    const captured = fs.existsSync(captureFile) ? fs.readFileSync(captureFile, 'utf8') : '';
    assert.equal(captured, '', 'aws must never run with an unset R2_ENDPOINT - set -u must abort the command before exec');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('edge: both R2_ENDPOINT and R2_BACKUP_BUCKET missing - still fails fast, no partial upload attempt', () => {
  const { tmpDir, binDir, captureFile } = makeFixture([
    'POSTGRES_USER=testuser',
    'POSTGRES_DB=testdb',
    'R2_ACCESS_KEY_ID=test-access-key',
    'R2_SECRET_ACCESS_KEY=test-secret-key',
    '',
  ]);
  try {
    assert.throws(() => runScript(tmpDir, binDir, {}));
    const captured = fs.existsSync(captureFile) ? fs.readFileSync(captureFile, 'utf8') : '';
    assert.equal(captured, '', 'aws must never be invoked when both destination vars are unset');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('edge: deploy/.env value with an embedded unquoted space fails loud (command-not-found) rather than silently truncating the value', () => {
  // `R2_BACKUP_BUCKET=foo bar` sourced by sh is "run `bar` with
  // R2_BACKUP_BUCKET=foo in its environment", not "set R2_BACKUP_BUCKET to
  // 'foo bar'". Proves the known dotenv-vs-POSIX-sh quoting gap (acknowledged
  // in the script's own review-finding comment) fails safe here, rather than
  // silently uploading to a truncated/wrong bucket name.
  const { tmpDir, binDir, captureFile } = makeFixture([
    'POSTGRES_USER=testuser',
    'POSTGRES_DB=testdb',
    'R2_ACCESS_KEY_ID=test-access-key',
    'R2_SECRET_ACCESS_KEY=test-secret-key',
    'R2_ENDPOINT=https://example.r2.cloudflarestorage.com',
    'R2_BACKUP_BUCKET=foo qa-edge-case-unused-command-xyz',
    '',
  ]);
  try {
    assert.throws(() => runScript(tmpDir, binDir, {}), /./, 'sourcing a space-valued line must fail the script, not silently proceed');
    const captured = fs.existsSync(captureFile) ? fs.readFileSync(captureFile, 'utf8') : '';
    assert.doesNotMatch(captured, /\[foo\]/, 'must never reach aws with a truncated "foo" bucket value');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('edge: R2_BACKUP_BUCKET set but empty produces a malformed s3:// URI with no guard rejecting it', () => {
  // set -u only checks "is this variable bound", not "is it non-empty". An
  // owner typo leaving `R2_BACKUP_BUCKET=` in deploy/.env passes the
  // unbound-variable check and reaches aws with a triple-slash URI.
  const { tmpDir, binDir, captureFile } = makeFixture([
    'POSTGRES_USER=testuser',
    'POSTGRES_DB=testdb',
    'R2_ACCESS_KEY_ID=test-access-key',
    'R2_SECRET_ACCESS_KEY=test-secret-key',
    'R2_ENDPOINT=https://example.r2.cloudflarestorage.com',
    'R2_BACKUP_BUCKET=',
    '',
  ]);
  try {
    // Real awscli would reject this bucket-less URI itself (network call) -
    // our stub doesn't validate, so a successful stub run here demonstrates
    // the script's own total lack of a guard, not that the upload would
    // actually succeed against real R2.
    runScript(tmpDir, binDir, {});
    const captured = fs.readFileSync(captureFile, 'utf8');
    assert.match(
      captured,
      /\[s3:\/\/\/backups\//,
      'an empty R2_BACKUP_BUCKET reaches aws as a bucket-less s3:/// URI, uncaught by anything in this script'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('edge: a CRLF line ending on the R2_BACKUP_BUCKET line carries a literal \\r into the uploaded S3 key', () => {
  // Plausible real mistake: owner edits deploy/.env with a Windows-side
  // editor/clipboard. No test anywhere in this PR exercises non-LF line
  // endings in deploy/.env.
  const { tmpDir, binDir, captureFile } = makeFixture([
    'POSTGRES_USER=testuser',
    'POSTGRES_DB=testdb',
    'R2_ACCESS_KEY_ID=test-access-key',
    'R2_SECRET_ACCESS_KEY=test-secret-key',
    'R2_ENDPOINT=https://example.r2.cloudflarestorage.com',
    '',
  ]);
  // Append the bucket line with an explicit CRLF, bypassing the \n-joined
  // helper above so the \r survives exactly. makeFixture's trailing '' entry
  // above guarantees the file already ends in \n before this append, so the
  // CRLF line lands as its own line rather than fusing onto the previous one.
  fs.appendFileSync(path.join(tmpDir, 'deploy', '.env'), 'R2_BACKUP_BUCKET=test-backup-bucket\r\n');
  try {
    runScript(tmpDir, binDir, {});
    const captured = fs.readFileSync(captureFile, 'utf8');
    assert.match(
      captured,
      /test-backup-bucket\r\/backups\//,
      'the stray \\r from a CRLF-terminated line is not stripped and lands inside the S3 key the script constructs'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('edge: two overlapping invocations in the same second clobber each other\'s dump via the shared /tmp path', () => {
  // AC-5's own test only proves consecutive NIGHTLY runs get distinct R2
  // keys (different TIMESTAMP). It says nothing about two invocations
  // overlapping within the same wall-clock second (e.g. an operator manually
  // running the script while the timer also fires it) - DUMP_FILE is built
  // from TIMESTAMP alone, with no PID/mktemp uniqueness, so two concurrent
  // runs share the exact same /tmp path. This forces that collision
  // deterministically (a stubbed `date` always returns the same value) and
  // shows one run's own content never reaches its own upload.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-backup-race-'));
  const binDir = path.join(tmpDir, 'bin');
  const captureDir = path.join(tmpDir, 'captures');
  fs.mkdirSync(binDir);
  fs.mkdirSync(captureDir);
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
  fs.writeFileSync(path.join(tmpDir, 'deploy', 'docker-compose.yml'), 'services: {}\n');

  // Fixed sentinel TIMESTAMP, chosen far in the future so it can never
  // collide with a real file left by anything else on this machine.
  const FIXED_TS = '20991231T235900Z';
  fs.writeFileSync(path.join(binDir, 'date'), `#!/bin/sh\necho '${FIXED_TS}'\n`);
  fs.writeFileSync(
    path.join(binDir, 'docker'),
    // RUN_ID=B deliberately starts slower, so it overwrites A's
    // already-written dump file before A gets to upload it.
    `#!/bin/sh\nif [ "\${RUN_ID:-}" = "B" ]; then sleep 0.3; fi\nprintf 'dump-content-%s' "\${RUN_ID:-}"\n`
  );
  fs.writeFileSync(
    path.join(binDir, 'aws'),
    // $3 is the local dump file path in `aws s3 cp "$DUMP_FILE" "s3://..." --endpoint-url "$R2_ENDPOINT"`.
    `#!/bin/sh\nif [ "\${RUN_ID:-}" = "A" ]; then sleep 1.5; fi\n` +
      `CONTENT=$(cat "$3" 2>/dev/null || echo __MISSING__)\n` +
      `echo "CONTENT=$CONTENT" > "${captureDir}/upload-\${RUN_ID:-unknown}.txt"\n`
  );
  fs.chmodSync(path.join(binDir, 'date'), 0o755);
  fs.chmodSync(path.join(binDir, 'docker'), 0o755);
  fs.chmodSync(path.join(binDir, 'aws'), 0o755);

  const wrapper = `
    export PATH="${binDir}:$PATH"
    export HOME="${process.env.HOME}"
    (RUN_ID=A sh "${SCRIPT_PATH}") &
    pid_a=$!
    (RUN_ID=B sh "${SCRIPT_PATH}") &
    pid_b=$!
    wait "$pid_a"; wait "$pid_b"
    exit 0
  `;

  try {
    execFileSync('sh', ['-c', wrapper], { cwd: tmpDir });

    const uploadAPath = path.join(captureDir, 'upload-A.txt');
    const uploadBPath = path.join(captureDir, 'upload-B.txt');
    assert.ok(fs.existsSync(uploadAPath), 'run A must have reached its own aws stub');
    assert.ok(fs.existsSync(uploadBPath), 'run B must have reached its own aws stub');

    const uploadA = fs.readFileSync(uploadAPath, 'utf8').trim();
    const uploadB = fs.readFileSync(uploadBPath, 'utf8').trim();

    // B is unaffected (it ran its slow docker write, then uploaded immediately,
    // then its own EXIT trap removed the shared file - all before A wakes up).
    assert.equal(uploadB, 'CONTENT=dump-content-B');

    // The actual bug: A's own dump content ("dump-content-A") is never the
    // thing that reaches A's own upload - it was already overwritten by B's
    // write to the identical /tmp path, and/or removed outright by B's
    // cleanup trap by the time A wakes up. Either manifestation proves the
    // same underlying collision.
    assert.notEqual(
      uploadA,
      'CONTENT=dump-content-A',
      `run A's own dump never reached its own upload - got "${uploadA}". This demonstrates a real data-loss ` +
        'risk from two overlapping invocations sharing one non-unique /tmp path (no mktemp, no PID in the filename).'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(`/tmp/aihub-backup-${FIXED_TS}.pgdump`, { force: true });
  }
});
