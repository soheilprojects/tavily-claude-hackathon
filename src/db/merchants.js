import { newId, nowIso, plain, tx } from './client.js';
import { slugify, upsertTag } from './tags.js';

const EDITABLE = [
  'name', 'description', 'status', 'website_url', 'ordering_url', 'phone', 'email',
  'logo_url', 'price_level', 'home_area', 'claimed_by_user_id', 'last_verified_at',
];

function uniqueSlug(db, name) {
  const base = slugify(name) || 'merchant';
  let slug = base;
  for (let n = 2; db.prepare('SELECT 1 FROM merchants WHERE slug = ?').get(slug); n++) slug = `${base}-${n}`;
  return slug;
}

function withTags(db, merchant) {
  if (!merchant) return undefined;
  const tags = db
    .prepare(
      `SELECT t.type, t.name, t.slug FROM tags t
       JOIN merchant_tags mt ON mt.tag_id = t.id
       WHERE mt.merchant_id = ? ORDER BY t.type, t.name`,
    )
    .all(merchant.id)
    .map(plain);
  return { ...merchant, tags };
}

/**
 * Create a merchant. `tags` is an optional list of {type, name}.
 * Returns the merchant with its tags.
 */
export function createMerchant(db, { tags = [], ...fields }) {
  if (!fields.name?.trim()) throw new Error('Merchant name is required');
  return tx(db, () => {
    const id = newId();
    const now = nowIso();
    const cols = EDITABLE.filter((c) => fields[c] !== undefined);
    db.prepare(
      `INSERT INTO merchants (id, slug, created_at, updated_at${cols.map((c) => `, ${c}`).join('')})
       VALUES (?, ?, ?, ?${cols.map(() => ', ?').join('')})`,
    ).run(id, uniqueSlug(db, fields.name), now, now, ...cols.map((c) => fields[c] ?? null));
    if (tags.length) setMerchantTags(db, id, tags);
    return getMerchant(db, id);
  });
}

/** Look up by id or slug. */
export function getMerchant(db, idOrSlug) {
  const row = db.prepare('SELECT * FROM merchants WHERE id = ? OR slug = ?').get(idOrSlug, idOrSlug);
  return withTags(db, plain(row));
}

/** Patch editable fields. Slug stays stable so URLs don't break. */
export function updateMerchant(db, id, patch) {
  const cols = EDITABLE.filter((c) => patch[c] !== undefined);
  if (cols.length) {
    const res = db
      .prepare(`UPDATE merchants SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
      .run(...cols.map((c) => patch[c]), nowIso(), id);
    if (res.changes === 0) throw new Error(`Merchant not found: ${id}`);
  }
  return getMerchant(db, id);
}

/** Replace a merchant's tags with the given list of {type, name}. */
export function setMerchantTags(db, merchantId, tags) {
  return tx(db, () => {
    db.prepare('DELETE FROM merchant_tags WHERE merchant_id = ?').run(merchantId);
    const link = db.prepare('INSERT OR IGNORE INTO merchant_tags (merchant_id, tag_id) VALUES (?, ?)');
    for (const t of tags) link.run(merchantId, upsertTag(db, t).id);
  });
}

/**
 * List merchants.
 * - status: one status or an array of statuses
 * - tagSlugs: merchant must have ALL of these tag slugs (cuisine or dietary)
 * - q: case-insensitive match on name or description
 */
export function listMerchants(db, { status, tagSlugs = [], q } = {}) {
  const where = [];
  const params = [];
  if (status) {
    const list = [].concat(status);
    where.push(`m.status IN (${list.map(() => '?').join(', ')})`);
    params.push(...list);
  }
  if (q) {
    where.push("(m.name LIKE ? ESCAPE '\\' OR m.description LIKE ? ESCAPE '\\')");
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    params.push(like, like);
  }
  if (tagSlugs.length) {
    where.push(
      `(SELECT COUNT(DISTINCT t.slug) FROM merchant_tags mt JOIN tags t ON t.id = mt.tag_id
        WHERE mt.merchant_id = m.id AND t.slug IN (${tagSlugs.map(() => '?').join(', ')})) = ?`,
    );
    params.push(...tagSlugs, new Set(tagSlugs).size);
  }
  const sql = `SELECT m.* FROM merchants m ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY m.name`;
  return db.prepare(sql).all(...params).map((r) => withTags(db, plain(r)));
}
