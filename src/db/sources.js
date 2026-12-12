import { newId, nowIso, plain, tx } from './client.js';

export const SOURCE_TYPES = [
  'website', 'facebook', 'instagram', 'yelp', 'google_maps', 'foursquare', 'nextdoor', 'directory', 'ordering', 'other',
];

/**
 * Canonical form of a URL so the same page isn't stored twice: http(s) only,
 * lowercase host without "www.", no hash, no utm_* tracking params, no trailing slash.
 */
export function normalizeUrl(raw) {
  const text = String(raw ?? '').trim();
  let u;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    throw new Error(`Invalid URL: ${raw}`);
  }
  if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.')) throw new Error(`Invalid URL: ${raw}`);
  u.protocol = 'https:';
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
  u.hash = '';
  for (const key of [...u.searchParams.keys()]) if (key.toLowerCase().startsWith('utm_')) u.searchParams.delete(key);
  u.pathname = u.pathname.replace(/\/+$/, '');
  return u.toString().replace(/\/$/, '');
}

/** Guess the source type from the URL host. */
export function guessSourceType(url) {
  const host = new URL(normalizeUrl(url)).hostname;
  const is = (d) => host === d || host.endsWith(`.${d}`);
  if (is('facebook.com')) return 'facebook';
  if (is('instagram.com')) return 'instagram';
  if (is('yelp.com')) return 'yelp';
  if (is('foursquare.com')) return 'foursquare';
  if (is('nextdoor.com')) return 'nextdoor';
  if (host === 'maps.google.com' || host === 'maps.app.goo.gl' || (is('google.com') && url.includes('/maps'))) return 'google_maps';
  return 'website';
}

export function getSourceByUrl(db, url) {
  return plain(db.prepare('SELECT * FROM merchant_sources WHERE url = ?').get(normalizeUrl(url)));
}

/**
 * Add a source; if the URL is already stored, returns the existing row unchanged.
 * merchant_id may be omitted for directory sites that list many trucks.
 */
export function addSource(db, s) {
  const type = s.type ?? guessSourceType(s.url);
  if (!SOURCE_TYPES.includes(type)) throw new Error(`Unknown source type: ${type}`);
  const url = normalizeUrl(s.url);
  return tx(db, () => {
    const existing = getSourceByUrl(db, url);
    if (existing) return existing;
    if (s.is_primary && s.merchant_id) {
      db.prepare('UPDATE merchant_sources SET is_primary = 0 WHERE merchant_id = ?').run(s.merchant_id);
    }
    const id = newId();
    db.prepare(
      `INSERT INTO merchant_sources
         (id, merchant_id, type, url, external_id, is_primary, rating, review_count, crawl_enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, s.merchant_id ?? null, type, url, s.external_id ?? null, s.is_primary ? 1 : 0, s.rating ?? null,
      s.review_count ?? null, s.crawl_enabled === false ? 0 : 1, nowIso(),
    );
    return plain(db.prepare('SELECT * FROM merchant_sources WHERE id = ?').get(id));
  });
}

export function listSources(db, merchantId) {
  return db
    .prepare('SELECT * FROM merchant_sources WHERE merchant_id = ? ORDER BY is_primary DESC, type')
    .all(merchantId)
    .map(plain);
}

/** Sources due for a crawl: enabled, and never crawled or last crawled before `olderThan`. */
export function listCrawlable(db, { olderThan = new Date(Date.now() - 24 * 3600 * 1000), limit = 50 } = {}) {
  return db
    .prepare(
      `SELECT * FROM merchant_sources
       WHERE crawl_enabled = 1 AND (last_crawled_at IS NULL OR last_crawled_at < ?)
       ORDER BY last_crawled_at IS NOT NULL, last_crawled_at
       LIMIT ?`,
    )
    .all(new Date(olderThan).toISOString(), limit)
    .map(plain);
}

/**
 * Record a crawl result. status: 'ok' | 'error'. For 'ok', pass a hash of the
 * page content; returns { changed } so callers can skip re-extracting pages
 * that haven't changed.
 */
export function recordCrawl(db, { id, status, contentHash }) {
  if (!['ok', 'error'].includes(status)) throw new Error(`Unknown crawl status: ${status}`);
  const src = db.prepare('SELECT content_hash FROM merchant_sources WHERE id = ?').get(id);
  if (!src) throw new Error(`Source not found: ${id}`);
  const now = nowIso();
  if (status === 'error') {
    db.prepare("UPDATE merchant_sources SET last_crawled_at = ?, last_crawl_status = 'error' WHERE id = ?").run(now, id);
    return { changed: false };
  }
  const changed = src.content_hash !== (contentHash ?? null);
  db.prepare('UPDATE merchant_sources SET last_crawled_at = ?, last_crawl_status = ?, content_hash = ? WHERE id = ?')
    .run(now, changed ? 'ok' : 'unchanged', contentHash ?? null, id);
  return { changed };
}
