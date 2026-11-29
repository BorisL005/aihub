'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SERVICE_PATH = path.join(__dirname, '..', 'aihub-backup.service');
const TIMER_PATH = path.join(__dirname, '..', 'aihub-backup.timer');

test('AC-1: the service unit runs pg-backup.sh once, after Docker is up', () => {
  const unit = fs.readFileSync(SERVICE_PATH, 'utf8');
  assert.match(unit, /^Type=oneshot\s*$/m);
  assert.match(unit, /^ExecStart=.*\/pg-backup\.sh\s*$/m);
  assert.match(unit, /^After=docker\.service\s*$/m);
  assert.match(unit, /^Requires=docker\.service\s*$/m);
});

test('AC-1: the timer fires the service nightly and is installed into timers.target', () => {
  const timer = fs.readFileSync(TIMER_PATH, 'utf8');
  assert.match(timer, /^OnCalendar=/m);
  assert.match(timer, /^WantedBy=timers\.target\s*$/m);
});

// Round-2 review finding, regression guard (same pattern as cloud-init.test.js's rsync/
// awscli guards): OnCalendar without an explicit zone is evaluated against the node's
// local time, not the 03:00 UTC this ticket/PR document - this would have let that
// silently regress again with no test noticing.
test('AC-1 (regression): OnCalendar names UTC explicitly, not the node-local timezone', () => {
  const timer = fs.readFileSync(TIMER_PATH, 'utf8');
  assert.match(timer, /^OnCalendar=.*\bUTC\s*$/m, 'OnCalendar must name UTC explicitly');
});

test('AC-5: the timer is Persistent, so a run missed while the node was down still happens', () => {
  const timer = fs.readFileSync(TIMER_PATH, 'utf8');
  assert.match(timer, /^Persistent=true\s*$/m);
});

// AC-4: a failing pg-backup.sh (set -eu, non-zero exit) makes this a oneshot Type - systemd
// marks the unit failed and journald records it without any extra logging code in the script
// itself. Nothing to assert beyond "it is Type=oneshot" (checked above) and that no override
// silences failures.
test('AC-4: nothing marks the service as allowed to fail silently', () => {
  const unit = fs.readFileSync(SERVICE_PATH, 'utf8');
  assert.doesNotMatch(unit, /SuccessExitStatus/);
  assert.doesNotMatch(unit, /ExecStart=-/, 'a leading "-" on ExecStart would suppress a nonzero exit');
});
