'use strict';

// QA (KAN-13, PR #17): deploy-staging-workflow.test.js's existing KAN-13
// assertions are all regex-over-the-raw-YAML-text. That proves specific
// substrings exist but says nothing about whether the workflow is actually
// valid YAML, or whether the new step's embedded shell (both the runner-side
// script and the nested single-quoted script it ships over ssh to root@) is
// syntactically valid. These tests parse the real YAML (via python3's
// PyYAML - present on this workstation and on GitHub's hosted ubuntu-latest
// runner image; skipped, not failed, if unavailable) and run real `bash -n`
// against the extracted shell.

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const WORKFLOW_PATH = path.join(__dirname, '..', '..', 'deploy-staging.yml');
const BACKUP_STEP_NAME = 'Sync and install the nightly backup job';

let pyyamlAvailable = false;

before(() => {
  try {
    execFileSync('python3', ['-c', 'import yaml'], { stdio: 'ignore' });
    pyyamlAvailable = true;
  } catch {
    pyyamlAvailable = false;
  }
});

function loadWorkflow() {
  const out = execFileSync('python3', [
    '-c',
    'import json, sys, yaml\nprint(json.dumps(yaml.safe_load(sys.stdin.read())))',
  ], { input: fs.readFileSync(WORKFLOW_PATH, 'utf8'), encoding: 'utf8' });
  return JSON.parse(out);
}

function findBackupStep(doc) {
  const steps = Object.values(doc.jobs)[0].steps;
  return steps.find((s) => s.name === BACKUP_STEP_NAME);
}

function bashSyntaxCheck(script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-shell-'));
  const file = path.join(dir, 'script.sh');
  fs.writeFileSync(file, script);
  try {
    execFileSync('bash', ['-n', file]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('deploy-staging.yml parses as valid YAML and the KAN-13 step is a well-formed step object', (t) => {
  if (!pyyamlAvailable) return t.skip('python3/PyYAML not available in this environment');
  const doc = loadWorkflow();
  const jobs = Object.values(doc.jobs);
  assert.equal(jobs.length, 1);
  const backupStep = findBackupStep(doc);
  assert.ok(backupStep, 'the KAN-13 step must exist and parse as a distinct step entry');
  assert.equal(typeof backupStep.run, 'string');
  assert.ok(backupStep.run.length > 0);
});

test("the KAN-13 step's own run block is syntactically valid shell (bash -n), not just grep-matched", (t) => {
  if (!pyyamlAvailable) return t.skip('python3/PyYAML not available in this environment');
  const backupStep = findBackupStep(loadWorkflow());
  assert.ok(backupStep);
  // ubuntu-latest's default shell for a `run:` step with no explicit
  // `shell:` key is bash (`bash --noprofile --norc -eo pipefail {0}`).
  bashSyntaxCheck(backupStep.run);
});

test("the KAN-13 step's nested remote (ssh ... '...') script is also syntactically valid shell", (t) => {
  if (!pyyamlAvailable) return t.skip('python3/PyYAML not available in this environment');
  const backupStep = findBackupStep(loadWorkflow());
  assert.ok(backupStep);

  const match = backupStep.run.match(/ssh \$SSH_OPTS "root@\$STAGING_SERVER_IP" '([\s\S]*?)'\s*$/m);
  assert.ok(match, 'expected a single-quoted remote script passed over ssh in this step');
  // This runs on the staging node via `ssh root@host '<script>'`, under
  // root's login shell. `set -o pipefail` is not POSIX (dash rejects it with
  // "set: Illegal option -o pipefail"), so this assumes root's shell is
  // bash/ksh-family - true today, and the same assumption every other ssh
  // step in this workflow already makes, but untested anywhere else in this
  // PR and newly introduced by this specific step (earlier ssh steps are
  // plain one-liners with no inline `set` at all).
  bashSyntaxCheck(match[1]);
});
