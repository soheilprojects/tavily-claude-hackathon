// Consumer update feed: followed merchants stopping near a consumer's saved places.
import { newId, nowIso, plain, tx } from './client.js';
import { listFollows, listPlaces } from './consumers.js';
import { findOpen } from './schedules.js';

const DAY_MS = 24 * 3600 * 1000;
const iso = (t) => new Date(t).toISOString();

/**
 * Upcoming stops of followed merchants within the radius of any of the
 * consumer's places, between from and to (default: next 7 days). Each stop
 * appears once, tagged with its nearest place. Sorted by start time.
 * notifyOnly: only merchants followed with notify = 1.
 */
export function upcomingNearby(db, consumerId, { from = new Date(), to, notifyOnly = false } = {}) {
  const end = to ?? new Date(new Date(from).getTime() + 7 * DAY_MS);
  const merchantIds = listFollows(db, consumerId, { notifyOnly }).map((f) => f.merchant_id);
  if (!merchantIds.length) return [];
  const best = new Map();
  for (const place of listPlaces(db, consumerId)) {
    const stops = findOpen(db, {
      from, to: end, lat: place.lat, lng: place.lng, radiusMiles: place.radius_miles, merchantIds,
    });
    for (const s of stops) {
      const prev = best.get(s.id);
      if (!prev || s.distance_miles < prev.distance_miles) {
        best.set(s.id, { ...s, place_id: place.id, place_label: place.label });
      }
    }
  }
  return [...best.values()].sort(
    (a, b) => a.starts_at.localeCompare(b.starts_at) || a.distance_miles - b.distance_miles,
  );
}

/**
 * Add feed items for one consumer (consumerId) or everyone:
 * - nearby_stop: a followed (notify = 1) merchant has a stop near one of
 *   their places within the next horizonDays
 * - stop_cancelled: a stop they were told about has since been cancelled
 * Idempotent (unique per consumer + stop + kind). Returns the number added.
 */
export function refreshUpdates(db, { consumerId, now = new Date(), horizonDays = 7 } = {}) {
  const nowStr = iso(now);
  const consumerIds = consumerId
    ? [consumerId]
    : db.prepare('SELECT DISTINCT consumer_id FROM consumer_follows WHERE notify = 1').all().map((r) => r.consumer_id);
  const insert = db.prepare(
    `INSERT OR IGNORE INTO consumer_updates
       (id, consumer_id, merchant_id, schedule_id, place_id, kind, distance_miles, starts_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const cancelled = db.prepare(
    `SELECT u.* FROM consumer_updates u
     JOIN merchant_schedules s ON s.id = u.schedule_id
     JOIN consumer_follows f ON f.consumer_id = u.consumer_id AND f.merchant_id = u.merchant_id AND f.notify = 1
     WHERE u.consumer_id = ? AND u.kind = 'nearby_stop' AND s.status = 'cancelled' AND s.ends_at > ?`,
  );
  return tx(db, () => {
    let added = 0;
    for (const cid of consumerIds) {
      const to = new Date(new Date(now).getTime() + horizonDays * DAY_MS);
      for (const s of upcomingNearby(db, cid, { from: now, to, notifyOnly: true })) {
        added += insert.run(
          newId(), cid, s.merchant_id, s.id, s.place_id, 'nearby_stop', s.distance_miles, s.starts_at, nowIso(),
        ).changes;
      }
      for (const u of cancelled.all(cid, nowStr)) {
        added += insert.run(
          newId(), cid, u.merchant_id, u.schedule_id, u.place_id, 'stop_cancelled', u.distance_miles, u.starts_at,
          nowIso(),
        ).changes;
      }
    }
    return added;
  });
}

/**
 * A consumer's feed, newest first, with merchant, stop and place details.
 * - unseenOnly: skip items already marked seen
 * - since: only items created after this instant (for polling)
 */
export function listUpdates(db, consumerId, { unseenOnly = false, since, limit = 50 } = {}) {
  const where = ['u.consumer_id = ?'];
  const params = [consumerId];
  if (unseenOnly) where.push('u.seen_at IS NULL');
  if (since !== undefined) { where.push('u.created_at > ?'); params.push(iso(since)); }
  return db
    .prepare(
      `SELECT u.*, m.slug AS merchant_slug, m.name AS merchant_name,
              s.ends_at, s.status AS schedule_status, s.unit_label,
              l.name AS location_name, l.address, l.city, l.lat, l.lng, l.timezone,
              p.label AS place_label
       FROM consumer_updates u
       JOIN merchants m ON m.id = u.merchant_id
       JOIN merchant_schedules s ON s.id = u.schedule_id
       JOIN locations l ON l.id = s.location_id
       LEFT JOIN consumer_places p ON p.id = u.place_id
       WHERE ${where.join(' AND ')}
       ORDER BY u.created_at DESC, u.starts_at
       LIMIT ?`,
    )
    .all(...params, limit)
    .map(plain);
}

/** Mark feed items seen: a list of update ids, or 'all'. Returns rows changed. */
export function markSeen(db, consumerId, ids = 'all') {
  const now = nowIso();
  if (ids === 'all') {
    return db
      .prepare('UPDATE consumer_updates SET seen_at = ? WHERE consumer_id = ? AND seen_at IS NULL')
      .run(now, consumerId).changes;
  }
  if (!ids.length) return 0;
  return db
    .prepare(
      `UPDATE consumer_updates SET seen_at = ?
       WHERE consumer_id = ? AND seen_at IS NULL AND id IN (${ids.map(() => '?').join(', ')})`,
    )
    .run(now, consumerId, ...ids).changes;
}
