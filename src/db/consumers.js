import { newId, nowIso, plain } from './client.js';
import { getMerchant } from './merchants.js';

const CONSUMER_FIELDS = ['display_name', 'email', 'timezone'];
const PLACE_FIELDS = ['label', 'lat', 'lng', 'radius_miles'];

const normEmail = (e) => (e == null ? e : String(e).trim().toLowerCase() || null);

// ---------------------------------------------------------------- consumers

export function createConsumer(db, fields = {}) {
  const f = { ...fields, email: normEmail(fields.email) };
  const cols = CONSUMER_FIELDS.filter((c) => f[c] !== undefined);
  const id = newId();
  const now = nowIso();
  db.prepare(
    `INSERT INTO consumers (id, created_at, updated_at${cols.map((c) => `, ${c}`).join('')})
     VALUES (?, ?, ?${cols.map(() => ', ?').join('')})`,
  ).run(id, now, now, ...cols.map((c) => f[c]));
  return getConsumer(db, id);
}

/** Look up by id or email. */
export function getConsumer(db, idOrEmail) {
  return plain(
    db.prepare('SELECT * FROM consumers WHERE id = ? OR email = ?').get(idOrEmail, normEmail(idOrEmail)),
  );
}

export function updateConsumer(db, id, patch) {
  const p = { ...patch, ...(patch.email !== undefined && { email: normEmail(patch.email) }) };
  const cols = CONSUMER_FIELDS.filter((c) => p[c] !== undefined);
  if (cols.length) {
    const res = db
      .prepare(`UPDATE consumers SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...cols.map((c) => p[c]), nowIso(), id);
    if (res.changes === 0) throw new Error(`Consumer not found: ${id}`);
  }
  return getConsumer(db, id);
}

// ---------------------------------------------------------------- places

export function addPlace(db, consumerId, { label, lat, lng, radius_miles = 2 }) {
  if (!label?.trim()) throw new Error('Place label is required');
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('Place lat/lng are required');
  if (!(radius_miles > 0)) throw new Error('radius_miles must be > 0');
  const id = newId();
  db.prepare(
    `INSERT INTO consumer_places (id, consumer_id, label, lat, lng, radius_miles, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, consumerId, label.trim(), lat, lng, radius_miles, nowIso());
  return plain(db.prepare('SELECT * FROM consumer_places WHERE id = ?').get(id));
}

export function listPlaces(db, consumerId) {
  return db
    .prepare('SELECT * FROM consumer_places WHERE consumer_id = ? ORDER BY created_at, label')
    .all(consumerId)
    .map(plain);
}

export function updatePlace(db, id, patch) {
  const cols = PLACE_FIELDS.filter((c) => patch[c] !== undefined);
  if (cols.length) {
    const res = db
      .prepare(`UPDATE consumer_places SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
      .run(...cols.map((c) => patch[c]), id);
    if (res.changes === 0) throw new Error(`Place not found: ${id}`);
  }
  return plain(db.prepare('SELECT * FROM consumer_places WHERE id = ?').get(id));
}

export function removePlace(db, id) {
  db.prepare('DELETE FROM consumer_places WHERE id = ?').run(id);
}

// ---------------------------------------------------------------- follows

function resolveMerchantId(db, idOrSlug) {
  const m = getMerchant(db, idOrSlug);
  if (!m) throw new Error(`Merchant not found: ${idOrSlug}`);
  return m.id;
}

/** Follow a merchant (by id or slug). Following again just updates `notify`. */
export function followMerchant(db, consumerId, merchantIdOrSlug, { notify = true } = {}) {
  const merchantId = resolveMerchantId(db, merchantIdOrSlug);
  db.prepare(
    `INSERT INTO consumer_follows (consumer_id, merchant_id, notify, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (consumer_id, merchant_id) DO UPDATE SET notify = excluded.notify`,
  ).run(consumerId, merchantId, notify ? 1 : 0, nowIso());
  return plain(
    db.prepare('SELECT * FROM consumer_follows WHERE consumer_id = ? AND merchant_id = ?').get(consumerId, merchantId),
  );
}

export function unfollowMerchant(db, consumerId, merchantIdOrSlug) {
  const merchantId = resolveMerchantId(db, merchantIdOrSlug);
  db.prepare('DELETE FROM consumer_follows WHERE consumer_id = ? AND merchant_id = ?').run(consumerId, merchantId);
}

/** Merchants a consumer follows, with merchant name/slug/status. */
export function listFollows(db, consumerId, { notifyOnly = false } = {}) {
  return db
    .prepare(
      `SELECT f.*, m.slug AS merchant_slug, m.name AS merchant_name, m.status AS merchant_status
       FROM consumer_follows f JOIN merchants m ON m.id = f.merchant_id
       WHERE f.consumer_id = ? ${notifyOnly ? 'AND f.notify = 1' : ''}
       ORDER BY m.name`,
    )
    .all(consumerId)
    .map(plain);
}

/** Consumers following a merchant. */
export function listFollowers(db, merchantId, { notifyOnly = false } = {}) {
  return db
    .prepare(
      `SELECT c.*, f.notify, f.created_at AS followed_at
       FROM consumer_follows f JOIN consumers c ON c.id = f.consumer_id
       WHERE f.merchant_id = ? ${notifyOnly ? 'AND f.notify = 1' : ''}
       ORDER BY f.created_at`,
    )
    .all(merchantId)
    .map(plain);
}
