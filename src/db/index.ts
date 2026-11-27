/**
 * Lazy SQLite connection (better-sqlite3, synchronous). Never opened at import time.
 *
 * Path: DB_PATH, else `${DATA_DIR || './data'}/hajri.db`. Runs migrations (PRAGMA user_version),
 * reference data, and the demo seed (when `workers` is empty and HAJRI_SKIP_SEED !== '1').
 * If the data dir is not writable (e.g. a bind mount owned by another uid) it falls back to
 * os.tmpdir(), then to :memory:. The app must always boot (spec §1 rule 2).
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { log } from '@/lib/logger';
import { MIGRATIONS } from './schema';
import { seedReferenceData } from './reference';
import { seedDemoData } from './seed';

type DB = Database.Database;

let _db: DB | null = null;
let _path: string | null = null;

export function resolveDbPath(): string {
  const explicit = process.env.DB_PATH?.trim();
  if (explicit) return explicit;
  const dir = process.env.DATA_DIR?.trim() || './data';
  return path.join(dir, 'hajri.db');
}

/** The file actually in use (after any fallback). */
export function dbPath(): string | null {
  return _path;
}

function migrate(db: DB): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
    log.info('db.migrated', { to: v + 1 });
  }
}

function openAt(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new Database(file);
  try {
    if (file !== ':memory:') db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 3000');
    migrate(db); // the first write: fails here if the file/dir is read-only
    return db;
  } catch (e) {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    throw e;
  }
}

function openWithFallback(): { db: DB; file: string } {
  const wanted = resolveDbPath();
  const candidates = [wanted];
  if (wanted !== ':memory:') candidates.push(path.join(os.tmpdir(), 'hajri-call', 'hajri.db'), ':memory:');
  let lastErr: unknown = null;
  for (const file of candidates) {
    try {
      const db = openAt(file);
      if (file !== wanted) log.warn('db.fallback', { wanted, using: file, reason: String(lastErr) });
      return { db, file };
    } catch (e) {
      lastErr = e;
      log.warn('db.open_failed', { file, error: String(e) });
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Could not open any database');
}

export function getDb(): DB {
  if (_db) return _db;
  const { db, file } = openWithFallback();
  // Publish the singleton BEFORE seeding: seed code calls getDb()/clock.now() re-entrantly.
  _db = db;
  _path = file;
  try {
    seedReferenceData(db);
  } catch (e) {
    log.error('db.reference_seed_failed', { error: String(e) });
  }
  if (process.env.HAJRI_SKIP_SEED !== '1') {
    try {
      const n = (db.prepare('SELECT COUNT(*) AS n FROM workers').get() as { n: number }).n;
      if (n === 0) {
        const t0 = Date.now();
        seedDemoData();
        log.info('db.seeded', { ms: Date.now() - t0, file });
      }
    } catch (e) {
      log.error('db.seed_failed', { error: String(e), stack: e instanceof Error ? e.stack : undefined });
    }
  }
  return db;
}

/** Tests only: close and forget the singleton so the next getDb() starts fresh. */
export function resetDbForTests(): void {
  if (_db) {
    try {
      _db.close();
    } catch {
      /* ignore */
    }
  }
  _db = null;
  _path = null;
}
