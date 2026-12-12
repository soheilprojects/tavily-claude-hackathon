import { newId, plain } from './client.js';

export const TAG_TYPES = ['cuisine', 'dietary'];

export function slugify(text) {
  return String(text)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // strip accents: "Camión" -> "Camion"
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Insert a tag if missing; returns the tag row either way. */
export function upsertTag(db, { type, name }) {
  if (!TAG_TYPES.includes(type)) throw new Error(`Unknown tag type: ${type}`);
  const slug = slugify(name);
  if (!slug) throw new Error('Tag name is empty');
  db.prepare('INSERT OR IGNORE INTO tags (id, type, name, slug) VALUES (?, ?, ?, ?)').run(newId(), type, name, slug);
  return plain(db.prepare('SELECT * FROM tags WHERE type = ? AND slug = ?').get(type, slug));
}

export function listTags(db, type) {
  const rows = type
    ? db.prepare('SELECT * FROM tags WHERE type = ? ORDER BY name').all(type)
    : db.prepare('SELECT * FROM tags ORDER BY type, name').all();
  return rows.map(plain);
}
