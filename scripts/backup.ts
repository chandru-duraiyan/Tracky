/**
 * Full JSON backup of every Tracky table (all accounts) to backups/.
 * Uses the database owner connection from DATABASE_URL, so keep the file
 * private. Restore instructions: README → Backup and recovery.
 *   npm run db:backup
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { connect } from './pg.ts';

const sql = connect();
try {
  const tables = {
    habits: await sql`select * from public.habits order by id`,
    habit_periods: await sql`select id, habit_id, user_id, start_date::text, end_date::text from public.habit_periods order by id`,
    entries: await sql`select id, habit_id, user_id, date::text, value, updated_at from public.entries order by id`,
    user_settings: await sql`select * from public.user_settings order by user_id, key`,
  };
  mkdirSync('backups', { recursive: true });
  const file = `backups/tracky-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(file, JSON.stringify({ app: 'tracky', kind: 'full-backup', createdAt: new Date().toISOString(), tables }, null, 2), { mode: 0o600 });
  console.log(`Backup written to ${file}: ${Object.entries(tables).map(([k, v]) => `${v.length} ${k}`).join(', ')}.`);
} catch (err) {
  console.error(`Backup failed: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
