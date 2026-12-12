import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/client.js';
import { createMerchant, getMerchant, listMerchants, setMerchantTags, updateMerchant } from '../src/db/merchants.js';
import { listTags, slugify, upsertTag } from '../src/db/tags.js';

test('slugify strips accents and punctuation', () => {
  assert.equal(slugify('El Camión'), 'el-camion');
  assert.equal(slugify("Tat's Truck!"), 'tats-truck');
});

test('upsertTag is idempotent and validates type', () => {
  const db = openDb(':memory:');
  const a = upsertTag(db, { type: 'cuisine', name: 'Mexican' });
  const b = upsertTag(db, { type: 'cuisine', name: 'mexican' });
  assert.equal(a.id, b.id);
  assert.throws(() => upsertTag(db, { type: 'vibe', name: 'chill' }), /Unknown tag type/);
  assert.equal(listTags(db, 'cuisine').length, 1);
});

test('create, get by slug, update, and unique slugs', () => {
  const db = openDb(':memory:');
  const m = createMerchant(db, {
    name: 'El Camión',
    website_url: 'https://www.elcamionseattle.com',
    tags: [{ type: 'cuisine', name: 'Mexican' }],
  });
  assert.equal(m.slug, 'el-camion');
  assert.equal(m.status, 'active');
  assert.deepEqual(m.tags.map((t) => t.slug), ['mexican']);
  assert.equal(getMerchant(db, 'el-camion').id, m.id);

  assert.equal(createMerchant(db, { name: 'El Camion' }).slug, 'el-camion-2');

  const u = updateMerchant(db, m.id, { status: 'catering_only' });
  assert.equal(u.status, 'catering_only');
  assert.equal(u.slug, 'el-camion');
  assert.throws(() => updateMerchant(db, 'missing', { name: 'x' }), /not found/);
  assert.throws(() => createMerchant(db, { name: '  ' }), /required/);
});

test('listMerchants filters by status, all tags, and text', () => {
  const db = openDb(':memory:');
  const taco = createMerchant(db, {
    name: 'Taco Truck',
    tags: [{ type: 'cuisine', name: 'Mexican' }, { type: 'dietary', name: 'Vegan' }],
  });
  createMerchant(db, { name: 'Burrito Bus', tags: [{ type: 'cuisine', name: 'Mexican' }] });
  createMerchant(db, { name: 'Egg Co', status: 'catering_only', description: '100% eggs' });

  assert.equal(listMerchants(db).length, 3);
  assert.equal(listMerchants(db, { tagSlugs: ['mexican'] }).length, 2);
  assert.deepEqual(listMerchants(db, { tagSlugs: ['mexican', 'vegan'] }).map((m) => m.id), [taco.id]);
  assert.equal(listMerchants(db, { status: 'active' }).length, 2);
  assert.equal(listMerchants(db, { q: 'bus' }).length, 1);
  assert.equal(listMerchants(db, { q: '100%' }).length, 1);
  assert.equal(listMerchants(db, { q: '%' }).length, 1); // % is literal, not a wildcard

  setMerchantTags(db, taco.id, []);
  assert.equal(listMerchants(db, { tagSlugs: ['vegan'] }).length, 0);
});
