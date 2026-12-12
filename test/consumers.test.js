import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/client.js';
import {
  addPlace, createConsumer, followMerchant, getConsumer, listFollowers, listFollows, listPlaces,
  unfollowMerchant, updateConsumer, updatePlace,
} from '../src/db/consumers.js';
import { upsertLocation } from '../src/db/locations.js';
import { createMerchant } from '../src/db/merchants.js';
import { addSchedule, cancelSchedule, findOpen } from '../src/db/schedules.js';
import { seed } from '../src/db/seed.js';
import { listUpdates, markSeen, refreshUpdates, upcomingNearby } from '../src/db/updates.js';

const FREMONT = { lat: 47.6510, lng: -122.3505 };
const BALLARD = { lat: 47.6687, lng: -122.3843 }; // ~2 mi from Fremont
const TACOMA = { lat: 47.2529, lng: -122.4443 };
const NOW = new Date('2026-12-14T16:00:00Z');
const at = (h) => new Date(NOW.getTime() + h * 3600 * 1000);

function setup() {
  const db = openDb(':memory:');
  const taco = createMerchant(db, { name: 'Taco Truck' });
  const pizza = createMerchant(db, { name: 'Pizza Truck' });
  const ballard = upsertLocation(db, { name: 'Ballard', ...BALLARD });
  const tacoma = upsertLocation(db, { name: 'Tacoma', ...TACOMA });
  const stop = (m, loc, h) => addSchedule(db, { merchant_id: m.id, location_id: loc.id, starts_at: at(h), ends_at: at(h + 3) });
  const c = createConsumer(db, { display_name: 'Ana', email: ' Ana@Example.com ' });
  const home = addPlace(db, c.id, { label: 'Home', ...FREMONT, radius_miles: 3 });
  return { db, taco, pizza, ballard, tacoma, stop, c, home };
}

test('consumers, places and follows', () => {
  const { db, taco, pizza, c, home } = setup();
  assert.equal(getConsumer(db, 'ana@example.com').id, c.id, 'email is normalized');
  assert.equal(updateConsumer(db, c.id, { display_name: 'Ana B' }).display_name, 'Ana B');
  assert.throws(() => addPlace(db, c.id, { label: 'Bad', ...FREMONT, radius_miles: 0 }), /radius/);
  assert.equal(updatePlace(db, home.id, { radius_miles: 5 }).radius_miles, 5);
  assert.equal(listPlaces(db, c.id).length, 1);

  followMerchant(db, c.id, 'taco-truck');
  followMerchant(db, c.id, 'taco-truck', { notify: false }); // second follow just updates notify
  followMerchant(db, c.id, pizza.id);
  assert.deepEqual(listFollows(db, c.id).map((f) => [f.merchant_slug, f.notify]), [['pizza-truck', 1], ['taco-truck', 0]]);
  assert.deepEqual(listFollows(db, c.id, { notifyOnly: true }).map((f) => f.merchant_slug), ['pizza-truck']);
  assert.deepEqual(listFollowers(db, taco.id).map((x) => x.id), [c.id]);
  unfollowMerchant(db, c.id, 'taco-truck');
  assert.equal(listFollows(db, c.id).length, 1);
  assert.throws(() => followMerchant(db, c.id, 'nope'), /not found/);

  db.prepare('DELETE FROM consumers WHERE id = ?').run(c.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM consumer_follows').get().n, 0, 'cascade');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM consumer_places').get().n, 0, 'cascade');
});

test('findOpen merchantIds filter', () => {
  const { db, taco, pizza, ballard, stop } = setup();
  stop(taco, ballard, 1);
  stop(pizza, ballard, 1);
  assert.equal(findOpen(db, { merchantIds: [taco.id] }).length, 1);
  assert.equal(findOpen(db, { merchantIds: [taco.id, pizza.id] }).length, 2);
  assert.deepEqual(findOpen(db, { merchantIds: [] }), []);
});

test('upcomingNearby keeps followed stops inside a place radius, nearest place wins', () => {
  const { db, taco, pizza, ballard, tacoma, stop, c } = setup();
  const near = stop(taco, ballard, 2);
  stop(taco, tacoma, 4); // far away
  stop(pizza, ballard, 2); // not followed
  stop(taco, ballard, 24 * 10); // beyond the default 7-day window
  followMerchant(db, c.id, 'taco-truck');
  const work = addPlace(db, c.id, { label: 'Work', lat: BALLARD.lat + 0.001, lng: BALLARD.lng, radius_miles: 1 });

  const rows = upcomingNearby(db, c.id, { from: NOW });
  assert.deepEqual(rows.map((r) => r.id), [near.id]);
  assert.equal(rows[0].place_id, work.id, 'Work is closer than Home');
  assert.ok(rows[0].distance_miles < 0.1);
});

test('refreshUpdates builds an idempotent feed with cancellations', () => {
  const { db, taco, pizza, ballard, stop, c, home } = setup();
  const s1 = stop(taco, ballard, 2);
  stop(pizza, ballard, 5);
  followMerchant(db, c.id, 'taco-truck');
  followMerchant(db, c.id, 'pizza-truck', { notify: false }); // muted

  assert.equal(refreshUpdates(db, { now: NOW }), 1);
  assert.equal(refreshUpdates(db, { now: NOW }), 0, 'idempotent');
  let feed = listUpdates(db, c.id);
  assert.equal(feed.length, 1);
  assert.equal(feed[0].kind, 'nearby_stop');
  assert.equal(feed[0].merchant_slug, 'taco-truck');
  assert.equal(feed[0].place_id, home.id);
  assert.equal(feed[0].place_label, 'Home');
  assert.equal(feed[0].location_name, 'Ballard');

  cancelSchedule(db, s1.id);
  assert.equal(refreshUpdates(db, { consumerId: c.id, now: NOW }), 1);
  assert.equal(refreshUpdates(db, { consumerId: c.id, now: NOW }), 0);
  feed = listUpdates(db, c.id);
  assert.deepEqual(feed.map((u) => u.kind).sort(), ['nearby_stop', 'stop_cancelled']);
  assert.ok(feed.every((u) => u.schedule_status === 'cancelled'));

  // Seen tracking
  assert.equal(markSeen(db, c.id, [feed[0].id]), 1);
  assert.equal(listUpdates(db, c.id, { unseenOnly: true }).length, 1);
  assert.equal(markSeen(db, c.id), 1);
  assert.equal(listUpdates(db, c.id, { unseenOnly: true }).length, 0);
  assert.equal(listUpdates(db, c.id, { since: new Date(Date.now() + 60_000) }).length, 0);
});

test('seed adds a demo consumer with a non-empty feed', () => {
  const db = openDb(':memory:');
  const from = new Date('2026-12-14T08:00:00Z');
  const counts = seed(db, { from, weeks: 1 });
  assert.equal(counts.consumers, 1);
  assert.ok(counts.updates > 0);
  assert.equal(seed(db, { from, weeks: 1 }).consumers, 0, 'seeding twice is a no-op');
  const c = getConsumer(db, 'demo@example.com');
  const slugs = new Set(listUpdates(db, c.id, { limit: 500 }).map((u) => u.merchant_slug));
  assert.ok(slugs.has('impeckable-chicken'));
  assert.ok(!slugs.has('el-camion'), 'El Camión stops are all outside the demo radii');
});
