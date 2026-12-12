import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/client.js';
import { boundingBox, haversineMiles } from '../src/db/geo.js';
import { upsertLocation } from '../src/db/locations.js';
import { createMerchant, updateMerchant } from '../src/db/merchants.js';
import {
  addRecurringSchedule, addSchedule, cancelSchedule, expandRecurring, findOpen, zonedToUtc,
} from '../src/db/schedules.js';

const DOWNTOWN = { lat: 47.6062, lng: -122.3321 };
const BALLARD = { lat: 47.6687, lng: -122.3843 };
const TACOMA = { lat: 47.2529, lng: -122.4443 };

test('haversine and bounding box', () => {
  const d = haversineMiles(DOWNTOWN.lat, DOWNTOWN.lng, TACOMA.lat, TACOMA.lng);
  assert.ok(d > 24 && d < 26, `Seattle-Tacoma ~25 mi, got ${d}`);
  const box = boundingBox(DOWNTOWN.lat, DOWNTOWN.lng, 5);
  assert.ok(box.minLat < DOWNTOWN.lat && box.maxLng > DOWNTOWN.lng);
});

test('zonedToUtc handles Pacific standard and daylight time', () => {
  assert.equal(zonedToUtc('2026-12-15', '11:00', 'America/Los_Angeles').toISOString(), '2026-12-15T19:00:00.000Z');
  assert.equal(zonedToUtc('2026-07-14', '11:00', 'America/Los_Angeles').toISOString(), '2026-07-14T18:00:00.000Z');
});

test('upsertLocation reuses the same place', () => {
  const db = openDb(':memory:');
  const a = upsertLocation(db, { name: 'Sand Point', ...BALLARD });
  const b = upsertLocation(db, { name: 'sand point', lat: BALLARD.lat + 0.0001, lng: BALLARD.lng });
  const c = upsertLocation(db, { name: 'Sand Point', ...TACOMA });
  assert.equal(a.id, b.id);
  assert.notEqual(a.id, c.id);
  const p1 = upsertLocation(db, { name: 'Brewery', ...DOWNTOWN, google_place_id: 'g1' });
  assert.equal(upsertLocation(db, { name: 'Renamed', ...TACOMA, google_place_id: 'g1' }).id, p1.id);
  assert.throws(() => upsertLocation(db, { name: 'x' }), /lat\/lng/);
});

test('expandRecurring creates dated rows once, in local time, incl. after-midnight end', () => {
  const db = openDb(':memory:');
  const m = createMerchant(db, { name: 'Taco Truck' });
  const loc = upsertLocation(db, { name: 'Ballard', ...BALLARD });
  // Tuesdays 11:00-14:00, Fridays 20:00-01:00
  addRecurringSchedule(db, { merchant_id: m.id, location_id: loc.id, day_of_week: 2, start_time: '11:00', end_time: '14:00', confidence: 0.3 });
  addRecurringSchedule(db, { merchant_id: m.id, location_id: loc.id, day_of_week: 5, start_time: '20:00', end_time: '01:00' });

  const from = new Date('2026-12-14T08:00:00Z'); // Monday Dec 14, 00:00 Pacific
  assert.equal(expandRecurring(db, { from, weeks: 2 }), 4);
  assert.equal(expandRecurring(db, { from, weeks: 2 }), 0, 'idempotent');

  const rows = db.prepare('SELECT starts_at, ends_at, confidence FROM merchant_schedules ORDER BY starts_at').all();
  assert.equal(rows[0].starts_at, '2026-12-15T19:00:00.000Z');
  assert.equal(rows[0].confidence, 0.3);
  assert.equal(rows[1].starts_at, '2026-12-19T04:00:00.000Z'); // Fri 20:00 PST
  assert.equal(rows[1].ends_at, '2026-12-19T09:00:00.000Z'); // Sat 01:00 PST

  assert.throws(() => addRecurringSchedule(db, { merchant_id: m.id, location_id: loc.id, day_of_week: 7, start_time: '11:00', end_time: '12:00' }), /day_of_week/);
});

test('findOpen: open now, window, near me, tags, cancelled and closed', () => {
  const db = openDb(':memory:');
  const taco = createMerchant(db, { name: 'Taco Truck', tags: [{ type: 'cuisine', name: 'Mexican' }] });
  const pizza = createMerchant(db, { name: 'Pizza Truck', tags: [{ type: 'cuisine', name: 'Pizza' }] });
  const ballard = upsertLocation(db, { name: 'Ballard', ...BALLARD });
  const tacoma = upsertLocation(db, { name: 'Tacoma', ...TACOMA });

  const noon = '2026-12-15T20:00:00.000Z';
  const tacoStop = addSchedule(db, { merchant_id: taco.id, location_id: ballard.id, starts_at: '2026-12-15T19:00:00Z', ends_at: '2026-12-15T22:00:00Z' });
  addSchedule(db, { merchant_id: pizza.id, location_id: tacoma.id, starts_at: '2026-12-15T19:00:00Z', ends_at: '2026-12-15T22:00:00Z' });
  addSchedule(db, { merchant_id: pizza.id, location_id: ballard.id, starts_at: '2026-12-17T19:00:00Z', ends_at: '2026-12-17T22:00:00Z' });

  assert.equal(findOpen(db, { at: noon }).length, 2);
  const near = findOpen(db, { at: noon, ...DOWNTOWN, radiusMiles: 10 });
  assert.deepEqual(near.map((r) => r.merchant_slug), ['taco-truck']);
  assert.ok(near[0].distance_miles > 3 && near[0].distance_miles < 6);

  const week = findOpen(db, { from: '2026-12-14T08:00:00Z', to: '2026-12-21T08:00:00Z' });
  assert.equal(week.length, 3);
  assert.equal(findOpen(db, { from: '2026-12-14T08:00:00Z', to: '2026-12-21T08:00:00Z', tagSlugs: ['pizza'] }).length, 2);

  cancelSchedule(db, tacoStop.id);
  assert.deepEqual(findOpen(db, { at: noon }).map((r) => r.merchant_slug), ['pizza-truck']);
  updateMerchant(db, pizza.id, { status: 'closed' });
  assert.equal(findOpen(db, { at: noon }).length, 0);

  assert.throws(() => addSchedule(db, { merchant_id: taco.id, location_id: ballard.id, starts_at: noon, ends_at: noon }), /after/);
});
