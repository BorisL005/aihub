'use strict';

// Review finding (AC-4/AC-1): receipt-schema.json must not drift from the schema actually
// seeded into project_types by the backend migration - this test reads the migration's own SQL
// and fails loudly the moment the two diverge, rather than trusting a hand-kept mirror.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SCHEMA_PATH = path.join(__dirname, '..', 'receipt-schema.json');
const MIGRATION_PATH = path.join(
  __dirname, '..', '..', '..', '..', '..', 'backend', 'src', 'main', 'resources', 'db', 'migration',
  'V2__seed_receipts_project_type.sql'
);

function schemaFromMigration() {
  const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
  const match = sql.match(/'(\{[\s\S]*?\})'::jsonb/);
  assert.ok(match, 'V2 migration must embed the receipts schema as a single-quoted JSON literal');
  return JSON.parse(match[1]);
}

test('AC-1/AC-4: receipt-schema.json is byte-for-byte the same schema V2 seeds into project_types', () => {
  const fromMigration = schemaFromMigration();
  const fromFile = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  assert.deepEqual(fromFile, fromMigration);
});
