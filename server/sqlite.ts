/**
 * Local database: a SQLite file (Node's built-in node:sqlite), used when
 * Tracky runs on your own machine. The live app on Vercel uses Supabase
 * Postgres instead (see db.ts); this adapter lets the same repo.ts queries
 * run on both.
 *
 * Local Tracky has a single user and no sign-in, so there is no per-user
 * scoping here: `asUser` ignores the user id and every row belongs to you.
 *
 * The file keeps the schema of the original SQLite version of Tracky, so an
 * existing data/tracky.db opens as it is.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Db, Tx } from './db.ts';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS habits (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT    NOT NULL,
    category      TEXT    NOT NULL CHECK (category IN ('do', 'dont')),
    description   TEXT    NOT NULL DEFAULT '',
    tracking_type TEXT    NOT NULL CHECK (tracking_type IN ('boolean', 'numeric')),
    target        REAL,
    unit          TEXT    NOT NULL DEFAULT '',
    weight        INTEGER NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 10),
    threshold     INTEGER NOT NULL DEFAULT 100 CHECK (threshold BETWEEN 1 AND 100),
    sort_order    INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT    NOT NULL
  );

  CREATE TABLE IF NOT EXISTS habit_periods (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    habit_id   INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
    start_date TEXT    NOT NULL,
    end_date   TEXT,
    CHECK (end_date IS NULL OR end_date >= start_date)
  );
  CREATE INDEX IF NOT EXISTS idx_periods_habit ON habit_periods(habit_id);

  CREATE TABLE IF NOT EXISTS entries (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    habit_id   INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
    date       TEXT    NOT NULL,
    value      REAL    NOT NULL CHECK (value >= 0),
    updated_at TEXT    NOT NULL,
    UNIQUE (habit_id, date)
  );
  CREATE INDEX IF NOT EXISTS idx_entries_date ON entries(date);

  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`;

/** Current time as an ISO string, like the timestamps the app already stores. */
const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

/**
 * Turns the Postgres SQL in repo.ts into SQLite SQL:
 *   $1 → ?1, drop ::type casts (dates and JSON are already text here),
 *   now() → an ISO timestamp, and user_settings → the local settings table,
 *   which is keyed by key alone (one user).
 */
export function toSqlite(sql: string): string {
  return sql
    .replace(/\$(\d+)/g, '?$1')
    .replace(/::(?:text|int|integer|jsonb|timestamptz)\b/g, '')
    .replace(/\bnow\(\)/g, NOW)
    .replace(/\bon conflict \(user_id, key\)/g, 'on conflict (key)')
    .replace(/\buser_settings\b/g, 'settings');
}

export function sqliteDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version < 1) db.exec('PRAGMA user_version = 1');

  const statements = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  const tx: Tx = {
    async query<T>(text: string, params: unknown[] = []) {
      let stmt = statements.get(text);
      if (!stmt) {
        stmt = db.prepare(toSqlite(text));
        statements.set(text, stmt);
      }
      return stmt.all(...(params as SQLInputValue[])) as T[];
    },
  };

  // One connection, so transactions run one after another, never interleaved.
  let queue: Promise<unknown> = Promise.resolve();

  return {
    asUser(_userId, fn) {
      const run = async () => {
        db.exec('BEGIN IMMEDIATE');
        try {
          const result = await fn(tx);
          db.exec('COMMIT');
          return result;
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      };
      const result = queue.then(run, run);
      queue = result.catch(() => {});
      return result;
    },
    async ping() {
      db.prepare('select 1').get();
    },
    async close() {
      await queue;
      db.close();
    },
  };
}
