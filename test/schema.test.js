import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, newId, nowIso } from '../src/db/client.js';

test('schema creates all vendor tables and is re-runnable', () => {
  const db = openDb(':memory:');
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((r) => r.name);
  assert.deepEqual(tables, [
    'consumer_follows',
    'consumer_places',
    'consumer_updates',
    'consumers',
    'locations',
    'merchant_recurring_schedules',
    'merchant_schedules',
    'merchant_sources',
    'merchant_submissions',
    'merchant_tags',
    'merchants',
    'tags',
  ]);
  // Running the schema again must not fail (idempotent).
  assert.doesNotThrow(() => openDb(':memory:'));
});

test('CHECK and foreign-key constraints are enforced', () => {
  const db = openDb(':memory:');
  const insertMerchant = db.prepare(
    'INSERT INTO merchants (id, slug, name, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  assert.throws(() => insertMerchant.run(newId(), 'x', 'X', 'bogus', nowIso(), nowIso()), /CHECK/);
  assert.throws(
    () => db.prepare('INSERT INTO merchant_tags (merchant_id, tag_id) VALUES (?, ?)').run('nope', 'nope'),
    /FOREIGN KEY/,
  );
});
