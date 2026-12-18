'use strict';

// QA (KAN-13, PR #17): this repo has no YAML/systemd linter wired into CI -
// cloud-init.test.js and aihub-backup-systemd.test.js assert specific
// substrings/lines via regex, which proves nothing about whether the
// surrounding document is actually well-formed. These tests add that: real
// YAML parsing for cloud-init.yaml (via python3's PyYAML - present on this
// workstation and on GitHub's hosted ubuntu-latest runner image; skipped,
// not failed, if unavailable so this doesn't flake an environment that
// genuinely lacks it) and a structural INI check for the two systemd unit
// files stricter than "does this one line match this one regex".

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const CLOUD_INIT_PATH = path.join(__dirname, '..', '..', 'cloud-init.yaml');
const SERVICE_PATH = path.join(__dirname, '..', 'aihub-backup.service');
const TIMER_PATH = path.join(__dirname, '..', 'aihub-backup.timer');

let pyyamlAvailable = false;

before(() => {
  try {
    execFileSync('python3', ['-c', 'import yaml'], { stdio: 'ignore' });
    pyyamlAvailable = true;
  } catch {
    pyyamlAvailable = false;
  }
});

test('cloud-init.yaml parses as valid YAML (not just matches a few regexes)', (t) => {
  if (!pyyamlAvailable) return t.skip('python3/PyYAML not available in this environment');
  const out = execFileSync('python3', [
    '-c',
    'import json, sys, yaml\nprint(json.dumps(yaml.safe_load(sys.stdin.read())))',
  ], { input: fs.readFileSync(CLOUD_INIT_PATH, 'utf8'), encoding: 'utf8' });
  const doc = JSON.parse(out);
  assert.ok(Array.isArray(doc.packages), 'packages: must parse as a list');
  assert.ok(Array.isArray(doc.runcmd), 'runcmd: must parse as a list');
  assert.ok(doc.packages.includes('awscli'));
  assert.ok(doc.packages.includes('rsync'));
});

test('aihub-backup.service is structurally well-formed systemd INI (sections, then key=value lines only)', () => {
  assertWellFormedUnit(SERVICE_PATH, ['Unit', 'Service']);
});

test('aihub-backup.timer is structurally well-formed systemd INI (sections, then key=value lines only)', () => {
  assertWellFormedUnit(TIMER_PATH, ['Unit', 'Timer', 'Install']);
});

function assertWellFormedUnit(unitPath, expectedSections) {
  const lines = fs.readFileSync(unitPath, 'utf8').split('\n');
  const seenSections = [];
  let currentSection = null;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const sectionMatch = line.match(/^\[([A-Za-z]+)\]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1];
      seenSections.push(currentSection);
      continue;
    }
    assert.ok(currentSection, `line outside any [Section]: "${line}"`);
    assert.match(
      line,
      /^[A-Za-z][A-Za-z0-9]*=\S.*$/,
      `line in [${currentSection}] is not a well-formed Key=Value directive: "${line}"`
    );
  }
  for (const section of expectedSections) {
    assert.ok(seenSections.includes(section), `expected a [${section}] section`);
  }
  // No duplicate section headers (systemd allows repeating a section to add
  // more keys, but this codebase's two unit files aren't written that way -
  // a repeat here is more likely an accidental copy-paste than intentional).
  const uniqueSections = new Set(seenSections);
  assert.equal(uniqueSections.size, seenSections.length, 'unexpected duplicate [Section] header');
}
