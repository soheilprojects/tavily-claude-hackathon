import { newId, nowIso, plain } from './client.js';
import { boundingBox, haversineMiles } from './geo.js';

const SAME_PLACE_MILES = 0.03; // ~50 m
const FIELDS = ['name', 'kind', 'address', 'city', 'state', 'postal_code', 'lat', 'lng', 'timezone', 'google_place_id'];

export function getLocation(db, id) {
  return plain(db.prepare('SELECT * FROM locations WHERE id = ?').get(id));
}

/**
 * Return an existing location if it's the same place (same google_place_id, or
 * same name within ~50 m); otherwise insert a new one.
 */
export function upsertLocation(db, loc) {
  if (!loc.name?.trim()) throw new Error('Location name is required');
  if (!Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) throw new Error('Location lat/lng are required');

  if (loc.google_place_id) {
    const hit = db.prepare('SELECT * FROM locations WHERE google_place_id = ?').get(loc.google_place_id);
    if (hit) return plain(hit);
  }
  const box = boundingBox(loc.lat, loc.lng, SAME_PLACE_MILES);
  const near = db
    .prepare(
      `SELECT * FROM locations WHERE lower(name) = lower(?)
       AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?`,
    )
    .all(loc.name.trim(), box.minLat, box.maxLat, box.minLng, box.maxLng)
    .find((r) => haversineMiles(loc.lat, loc.lng, r.lat, r.lng) <= SAME_PLACE_MILES);
  if (near) return plain(near);

  const cols = FIELDS.filter((c) => loc[c] !== undefined);
  const id = newId();
  db.prepare(
    `INSERT INTO locations (id, created_at${cols.map((c) => `, ${c}`).join('')})
     VALUES (?, ?${cols.map(() => ', ?').join('')})`,
  ).run(id, nowIso(), ...cols.map((c) => (c === 'name' ? loc.name.trim() : loc[c])));
  return getLocation(db, id);
}
