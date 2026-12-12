import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/client.js';
import { getMerchant, listMerchants } from '../src/db/merchants.js';
import { findOpen } from '../src/db/schedules.js';
import { seed } from '../src/db/seed.js';

test('seed loads the doc trucks and supports the main searches', () => {
  const db = openDb(':memory:');
  const from = new Date('2026-12-14T08:00:00Z'); // Monday 00:00 Pacific
  const counts = seed(db, { from, weeks: 1 });
  assert.equal(counts.merchants, 51);
  assert.ok(counts.schedules > 30);
  assert.equal(seed(db, { from, weeks: 1 }).merchants, 0, 'seeding twice is a no-op');

  assert.equal(getMerchant(db, 'sunny-up').status, 'catering_only');
  assert.deepEqual(listMerchants(db, { tagSlugs: ['mexican'] }).map((m) => m.slug), ['anitas-mexican-food', 'el-camion']);

  // Tuesday noon Pacific, within 5 miles of downtown Seattle
  const open = findOpen(db, { at: '2026-12-15T20:00:00Z', lat: 47.62, lng: -122.33, radiusMiles: 5 });
  const slugs = new Set(open.map((r) => r.merchant_slug));
  for (const s of ['where-ya-at-matt', 'impeckable-chicken', 'el-camion', 'tats-truck']) assert.ok(slugs.has(s), s);
  assert.ok(!slugs.has('just-a-pizza-my-mind'), 'Milton is outside 5 miles');
  assert.ok(open.every((r) => r.confidence === 0.3), 'seed schedules are flagged as sample data');
});
