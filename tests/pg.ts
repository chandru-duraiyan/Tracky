/**
 * Test database: a real Postgres engine (PGlite, in-process) with the same
 * migration files that run on Supabase. A minimal stand-in for Supabase's
 * `auth` schema (users table, auth.uid(), the anon/authenticated roles) is
 * created first, so Row Level Security behaves exactly as in production.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { ACT_AS_USER_SQL, claimsFor, type Db } from '../server/db.ts';

const MIGRATIONS = new URL('../supabase/migrations/', import.meta.url);

const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  grant usage on schema auth to anon, authenticated;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
  $$;
  grant execute on function auth.uid() to anon, authenticated;
`;

/**
 * Encode parameters the way the production driver (postgres.js) does, so
 * tests catch driver-specific surprises: it JSON-encodes every json/jsonb
 * parameter (even strings) and sends dates/timestamps as ISO timestamps.
 */
const toIso = (x: unknown) => (x instanceof Date ? x : new Date(x as string)).toISOString();
const PROD_SERIALIZERS = {
  114: (x: unknown) => JSON.stringify(x),
  3802: (x: unknown) => JSON.stringify(x),
  1082: toIso,
  1114: toIso,
  1184: toIso,
};

export interface TestDb extends Db {
  pg: PGlite;
  addUser(id: string, email?: string): Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  const pg = new PGlite();
  await pg.exec(SUPABASE_STUB);
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    await pg.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  }
  return {
    pg,
    async addUser(id, email = `${id.slice(-4)}@example.com`) {
      await pg.query('insert into auth.users (id, email) values ($1, $2)', [id, email]);
    },
    async asUser(userId, fn) {
      return pg.transaction(async (tx) => {
        await tx.query(ACT_AS_USER_SQL, [claimsFor(userId)]);
        return fn({ query: async (text, params) => (await tx.query(text, params, { serializers: PROD_SERIALIZERS })).rows as never[] });
      });
    },
    async ping() {
      await pg.query('select 1');
    },
    async close() {
      await pg.close();
    },
  };
}
