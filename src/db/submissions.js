import { newId, nowIso, plain, tx } from './client.js';
import { createMerchant } from './merchants.js';
import { addSource, getSourceByUrl, guessSourceType, normalizeUrl } from './sources.js';

export function getSubmission(db, id) {
  return plain(db.prepare('SELECT * FROM merchant_submissions WHERE id = ?').get(id));
}

/** Intake form: someone suggests a food truck by URL. */
export function createSubmission(db, s) {
  const url = normalizeUrl(s.submitted_url); // throws on junk input
  const id = newId();
  db.prepare(
    `INSERT INTO merchant_submissions
       (id, submitted_url, submitted_name, notes, submitter_user_id, submitter_email, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, url, s.submitted_name?.trim() || null, s.notes ?? null, s.submitter_user_id ?? null,
    s.submitter_email ?? null, nowIso(),
  );
  return getSubmission(db, id);
}

export function listPending(db) {
  return db.prepare("SELECT * FROM merchant_submissions WHERE status = 'pending' ORDER BY created_at").all().map(plain);
}

function requirePending(db, id) {
  const sub = getSubmission(db, id);
  if (!sub) throw new Error(`Submission not found: ${id}`);
  if (sub.status !== 'pending') throw new Error(`Submission already ${sub.status}`);
  return sub;
}

function review(db, id, status, merchantId) {
  db.prepare('UPDATE merchant_submissions SET status = ?, merchant_id = ?, reviewed_at = ? WHERE id = ?')
    .run(status, merchantId ?? null, nowIso(), id);
  return getSubmission(db, id);
}

/**
 * Approve a submission. If its URL already belongs to a merchant, it is marked
 * `duplicate` and linked to that merchant. Otherwise a merchant is created
 * (fields override the submitted name etc.) with the URL as its primary source.
 */
export function approveSubmission(db, id, fields = {}) {
  return tx(db, () => {
    const sub = requirePending(db, id);
    const existing = getSourceByUrl(db, sub.submitted_url);
    if (existing?.merchant_id) return review(db, id, 'duplicate', existing.merchant_id);

    const type = guessSourceType(sub.submitted_url);
    const name = fields.name ?? sub.submitted_name ?? new URL(sub.submitted_url).hostname.split('.')[0];
    const merchant = createMerchant(db, {
      ...fields,
      name,
      website_url: fields.website_url ?? (type === 'website' ? sub.submitted_url : undefined),
    });
    if (existing) {
      // URL was known but unowned (e.g. added during a crawl): attach it.
      db.prepare('UPDATE merchant_sources SET merchant_id = ?, is_primary = 1 WHERE id = ?').run(merchant.id, existing.id);
    } else {
      addSource(db, { merchant_id: merchant.id, url: sub.submitted_url, type, is_primary: true });
    }
    return review(db, id, 'approved', merchant.id);
  });
}

export function rejectSubmission(db, id) {
  return tx(db, () => {
    requirePending(db, id);
    return review(db, id, 'rejected');
  });
}
