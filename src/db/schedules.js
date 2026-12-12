import { newId, nowIso, plain } from './client.js';
import { boundingBox, haversineMiles } from './geo.js';

const iso = (t) => {
  const d = t instanceof Date ? t : new Date(t);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid time: ${t}`);
  return d.toISOString();
};
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

// ---------------------------------------------------------------- timezone helpers

/** Local wall-clock 'YYYY-MM-DD' for an instant in a timezone. */
export function localDate(instant, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(instant);
}

/** Offset (ms) of timeZone from UTC at the given instant. */
function tzOffsetMs(instant, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(instant).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Convert local 'YYYY-MM-DD' + 'HH:MM' in timeZone to a UTC Date (DST-aware). */
export function zonedToUtc(dateStr, timeStr, timeZone) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let utc = guess - tzOffsetMs(new Date(guess), timeZone);
  utc = guess - tzOffsetMs(new Date(utc), timeZone); // second pass fixes DST edges
  return new Date(utc);
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const dayOfWeek = (dateStr) => new Date(`${dateStr}T00:00:00Z`).getUTCDay();

// ---------------------------------------------------------------- one-off schedules

export function addSchedule(db, s) {
  const startsAt = iso(s.starts_at);
  const endsAt = iso(s.ends_at);
  if (endsAt <= startsAt) throw new Error('ends_at must be after starts_at');
  const id = newId();
  db.prepare(
    `INSERT INTO merchant_schedules
       (id, merchant_id, location_id, starts_at, ends_at, status, unit_label, source_id, confidence, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, s.merchant_id, s.location_id, startsAt, endsAt, s.status ?? 'scheduled', s.unit_label ?? null,
    s.source_id ?? null, s.confidence ?? 0.5, s.notes ?? null, nowIso(),
  );
  return plain(db.prepare('SELECT * FROM merchant_schedules WHERE id = ?').get(id));
}

export function cancelSchedule(db, id) {
  const res = db.prepare("UPDATE merchant_schedules SET status = 'cancelled' WHERE id = ?").run(id);
  if (res.changes === 0) throw new Error(`Schedule not found: ${id}`);
}

// ---------------------------------------------------------------- weekly patterns

export function addRecurringSchedule(db, r) {
  if (!Number.isInteger(r.day_of_week) || r.day_of_week < 0 || r.day_of_week > 6) {
    throw new Error('day_of_week must be 0 (Sunday) to 6');
  }
  if (!HHMM.test(r.start_time) || !HHMM.test(r.end_time)) throw new Error('Times must be HH:MM');
  if (r.start_time === r.end_time) throw new Error('start_time and end_time must differ');
  const id = newId();
  db.prepare(
    `INSERT INTO merchant_recurring_schedules
       (id, merchant_id, location_id, day_of_week, start_time, end_time, valid_from, valid_until,
        unit_label, confidence, source_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, r.merchant_id, r.location_id, r.day_of_week, r.start_time, r.end_time, r.valid_from ?? null,
    r.valid_until ?? null, r.unit_label ?? null, r.confidence ?? 0.5, r.source_id ?? null, nowIso(),
  );
  return plain(db.prepare('SELECT * FROM merchant_recurring_schedules WHERE id = ?').get(id));
}

/**
 * Turn weekly patterns into dated merchant_schedules rows for the next `weeks`
 * weeks, in each location's timezone. Safe to run repeatedly (existing rows,
 * including cancelled ones, are left alone). Returns the number of rows added.
 */
export function expandRecurring(db, { from = new Date(), weeks = 2, merchantId } = {}) {
  const rules = db
    .prepare(
      `SELECT r.*, l.timezone FROM merchant_recurring_schedules r
       JOIN locations l ON l.id = r.location_id
       ${merchantId ? 'WHERE r.merchant_id = ?' : ''}`,
    )
    .all(...(merchantId ? [merchantId] : []));
  const insert = db.prepare(
    `INSERT OR IGNORE INTO merchant_schedules
       (id, merchant_id, location_id, starts_at, ends_at, status, unit_label, recurring_schedule_id,
        source_id, confidence, created_at)
     VALUES (?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, ?)`,
  );
  const fromDate = new Date(from);
  let added = 0;
  for (const r of rules) {
    const today = localDate(fromDate, r.timezone);
    for (let i = 0; i < weeks * 7; i++) {
      const day = addDays(today, i);
      if (dayOfWeek(day) !== r.day_of_week) continue;
      if (r.valid_from && day < r.valid_from) continue;
      if (r.valid_until && day > r.valid_until) continue;
      const startsAt = zonedToUtc(day, r.start_time, r.timezone);
      const endDay = r.end_time < r.start_time ? addDays(day, 1) : day; // ends after midnight
      const endsAt = zonedToUtc(endDay, r.end_time, r.timezone);
      added += insert.run(
        newId(), r.merchant_id, r.location_id, startsAt.toISOString(), endsAt.toISOString(),
        r.unit_label, r.id, r.source_id, r.confidence, nowIso(),
      ).changes;
    }
  }
  return added;
}

// ---------------------------------------------------------------- search

/**
 * Find where merchants are open.
 * - at: an instant ("open now"), OR from/to: a window ("today", "this week")
 * - lat/lng/radiusMiles: only stops within the radius; results sorted by distance
 * - tagSlugs: merchant must have ALL these tags
 * - merchantId: one merchant's schedule; merchantIds: any of these merchants
 * Cancelled stops and closed/inactive merchants are excluded.
 */
export function findOpen(db, { at, from, to, lat, lng, radiusMiles, tagSlugs = [], merchantId, merchantIds } = {}) {
  const where = ["s.status != 'cancelled'", "m.status NOT IN ('closed', 'inactive')"];
  const params = [];
  if (at !== undefined) {
    where.push('s.starts_at <= ? AND s.ends_at > ?');
    params.push(iso(at), iso(at));
  } else {
    if (to !== undefined) { where.push('s.starts_at < ?'); params.push(iso(to)); }
    if (from !== undefined) { where.push('s.ends_at > ?'); params.push(iso(from)); }
  }
  const geo = lat !== undefined && lng !== undefined && radiusMiles !== undefined;
  if (geo) {
    const box = boundingBox(lat, lng, radiusMiles);
    where.push('l.lat BETWEEN ? AND ? AND l.lng BETWEEN ? AND ?');
    params.push(box.minLat, box.maxLat, box.minLng, box.maxLng);
  }
  if (merchantId) { where.push('m.id = ?'); params.push(merchantId); }
  if (merchantIds) {
    if (!merchantIds.length) return [];
    where.push(`m.id IN (${merchantIds.map(() => '?').join(', ')})`);
    params.push(...merchantIds);
  }
  if (tagSlugs.length) {
    where.push(
      `(SELECT COUNT(DISTINCT t.slug) FROM merchant_tags mt JOIN tags t ON t.id = mt.tag_id
        WHERE mt.merchant_id = m.id AND t.slug IN (${tagSlugs.map(() => '?').join(', ')})) = ?`,
    );
    params.push(...tagSlugs, new Set(tagSlugs).size);
  }
  const rows = db
    .prepare(
      `SELECT s.*, m.slug AS merchant_slug, m.name AS merchant_name, m.status AS merchant_status,
              l.name AS location_name, l.kind AS location_kind, l.address, l.city, l.lat, l.lng, l.timezone
       FROM merchant_schedules s
       JOIN merchants m ON m.id = s.merchant_id
       JOIN locations l ON l.id = s.location_id
       WHERE ${where.join(' AND ')}
       ORDER BY s.starts_at`,
    )
    .all(...params)
    .map(plain);
  if (!geo) return rows;
  return rows
    .map((r) => ({ ...r, distance_miles: haversineMiles(lat, lng, r.lat, r.lng) }))
    .filter((r) => r.distance_miles <= radiusMiles)
    .sort((a, b) => a.distance_miles - b.distance_miles || a.starts_at.localeCompare(b.starts_at));
}
