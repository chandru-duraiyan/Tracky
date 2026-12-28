/**
 * Applies supabase/migrations/*.sql in order, once each, recording what ran
 * in tracky_private.schema_migrations (a schema the Supabase Data API does
 * not expose). Safe to run repeatedly.  Usage: npm run db:migrate
 */
import { readdirSync, readFileSync } from 'node:fs';
import { connect } from './pg.ts';

const dir = new URL('../supabase/migrations/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const sql = connect();

try {
  await sql.unsafe(`
    create schema if not exists tracky_private;
    revoke all on schema tracky_private from public;
    create table if not exists tracky_private.schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    );
  `);
  const done = new Set((await sql`select name from tracky_private.schema_migrations`).map((r) => r.name as string));
  let applied = 0;
  for (const file of files) {
    if (done.has(file)) continue;
    process.stdout.write(`Applying ${file} … `);
    await sql.begin(async (tx) => {
      await tx.unsafe(readFileSync(new URL(file, dir), 'utf8'));
      await tx`insert into tracky_private.schema_migrations (name) values (${file})`;
    });
    console.log('done');
    applied++;
  }
  console.log(applied ? `${applied} migration(s) applied.` : 'Database is up to date.');
} catch (err) {
  console.error(`\nMigration failed: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
