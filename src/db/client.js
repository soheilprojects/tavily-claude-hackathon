// SQLite connection using Node's built-in node:sqlite (Node >= 22.13, no dependencies).
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SCHEMA = readFileSync(resolve(here, 'schema.sql'), 'utf8');

export const DEFAULT_DB_PATH = resolve(here, '../../data/foodtrucks.db');

/** Open (and create/migrate) the database. Use ':memory:' in tests. */
export function openDb(path = process.env.DB_PATH || DEFAULT_DB_PATH) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  return db;
}

export const newId = () => randomUUID();
export const nowIso = () => new Date().toISOString();

let savepointSeq = 0;

/**
 * Run fn atomically; rolls back if it throws. Uses savepoints, so calls can nest
 * (e.g. createMerchant -> setMerchantTags).
 */
export function tx(db, fn) {
  const sp = `sp_${++savepointSeq}`;
  db.exec(`SAVEPOINT ${sp}`);
  try {
    const out = fn();
    db.exec(`RELEASE ${sp}`);
    return out;
  } catch (err) {
    db.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`);
    throw err;
  }
}

/** node:sqlite returns null-prototype objects; make them plain for callers/JSON. */
export const plain = (row) => (row ? { ...row } : undefined);
