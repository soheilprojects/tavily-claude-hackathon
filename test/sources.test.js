import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/client.js';
import { createMerchant, getMerchant } from '../src/db/merchants.js';
import {
  addSource, guessSourceType, listCrawlable, listSources, normalizeUrl, recordCrawl,
} from '../src/db/sources.js';
import {
  approveSubmission, createSubmission, listPending, rejectSubmission,
} from '../src/db/submissions.js';

test('normalizeUrl canonicalizes and rejects junk', () => {
  assert.equal(normalizeUrl('http://WWW.ElCamionSeattle.com/'), 'https://elcamionseattle.com');
  assert.equal(normalizeUrl('anitasmexifood.com'), 'https://anitasmexifood.com');
  assert.equal(
    normalizeUrl('https://www.facebook.com/profile.php?id=100054218061333&utm_source=chatgpt.com#'),
    'https://facebook.com/profile.php?id=100054218061333',
  );
  assert.throws(() => normalizeUrl('javascript:alert(1)'), /Invalid URL/);
  assert.throws(() => normalizeUrl('not a url'), /Invalid URL/);
});

test('guessSourceType', () => {
  assert.equal(guessSourceType('https://www.facebook.com/offtherez'), 'facebook');
  assert.equal(guessSourceType('https://www.yelp.com/biz/x'), 'yelp');
  assert.equal(guessSourceType('https://www.google.com/maps/place/x'), 'google_maps');
  assert.equal(guessSourceType('https://notfacebook.com'), 'website');
});

test('addSource dedupes by URL and keeps one primary', () => {
  const db = openDb(':memory:');
  const m = createMerchant(db, { name: 'Off the Rez' });
  const a = addSource(db, { merchant_id: m.id, url: 'https://facebook.com/offtherez', is_primary: true });
  const b = addSource(db, { merchant_id: m.id, url: 'https://www.facebook.com/offtherez/' });
  assert.equal(a.id, b.id);
  assert.equal(a.type, 'facebook');
  addSource(db, { merchant_id: m.id, url: 'https://instagram.com/offtherez', is_primary: true });
  const sources = listSources(db, m.id);
  assert.equal(sources.filter((s) => s.is_primary).length, 1);
  assert.equal(sources[0].type, 'instagram');

  const dir = addSource(db, { url: 'https://www.seattlefoodtrucks.org', type: 'directory' });
  assert.equal(dir.merchant_id, null);
  assert.throws(() => addSource(db, { url: 'https://x.com', type: 'tiktok' }), /Unknown source type/);
});

test('crawl bookkeeping reports changed content', () => {
  const db = openDb(':memory:');
  const s = addSource(db, { url: 'https://elcamionseattle.com' });
  assert.equal(listCrawlable(db).length, 1);
  assert.deepEqual(recordCrawl(db, { id: s.id, status: 'ok', contentHash: 'h1' }), { changed: true });
  assert.deepEqual(recordCrawl(db, { id: s.id, status: 'ok', contentHash: 'h1' }), { changed: false });
  assert.deepEqual(recordCrawl(db, { id: s.id, status: 'ok', contentHash: 'h2' }), { changed: true });
  assert.equal(listCrawlable(db).length, 0, 'just crawled');
  assert.equal(listCrawlable(db, { olderThan: new Date(Date.now() + 1000) }).length, 1);
  assert.throws(() => recordCrawl(db, { id: 'missing', status: 'ok' }), /not found/);
});

test('submissions: approve creates merchant, duplicate links, reject', () => {
  const db = openDb(':memory:');
  const s1 = createSubmission(db, { submitted_url: 'https://www.tatsdeli.com/tats-truck', submitted_name: "Tat's Truck" });
  assert.equal(listPending(db).length, 1);

  const approved = approveSubmission(db, s1.id, { tags: [{ type: 'cuisine', name: 'Deli' }] });
  assert.equal(approved.status, 'approved');
  const m = getMerchant(db, approved.merchant_id);
  assert.equal(m.slug, 'tats-truck');
  assert.equal(m.website_url, 'https://tatsdeli.com/tats-truck');
  assert.equal(listSources(db, m.id)[0].is_primary, 1);
  assert.throws(() => approveSubmission(db, s1.id), /already approved/);

  const s2 = createSubmission(db, { submitted_url: 'tatsdeli.com/tats-truck/' });
  const dup = approveSubmission(db, s2.id);
  assert.equal(dup.status, 'duplicate');
  assert.equal(dup.merchant_id, m.id);

  const s3 = createSubmission(db, { submitted_url: 'https://spam.example.com' });
  assert.equal(rejectSubmission(db, s3.id).status, 'rejected');
  assert.equal(listPending(db).length, 0);
  assert.throws(() => createSubmission(db, { submitted_url: 'nope' }), /Invalid URL/);
});
