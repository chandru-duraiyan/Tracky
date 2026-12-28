/**
 * One-off: copy the old local SQLite database (data/tracky.db) into Supabase
 * for one account. The rows are written *as that user* (RLS applies), ids
 * are remapped, and counts are verified afterwards.
 *
 *   npm run db:import-sqlite -- --email you@example.com [--db data/tracky.db] [--replace]
 *
 * Sign up in the app first so the account exists.
 */
import { parseArgs } from 'node:util';
import { ACT_AS_USER_SQL, claimsFor, type Tx } from '../server/db.ts';
import { checkImport, getAll, importAll } from '../server/repo.ts';
import { connect } from './pg.ts';
import { readSqlite } from './sqlite-data.ts';

const { values } = parseArgs({
  options: { email: { type: 'string' }, db: { type: 'string', default: 'data/tracky.db' }, replace: { type: 'boolean', default: false } },
});
if (!values.email) {
  console.error('Usage: npm run db:import-sqlite -- --email you@example.com [--db data/tracky.db] [--replace]');
  process.exit(1);
}

// ---- read SQLite
const { data, counts } = readSqlite(values.db!);

const check = checkImport(data);
if (!check.ok) {
  console.error(`The SQLite data failed validation: ${check.error}`);
  process.exit(1);
}
console.log(`SQLite (${values.db}): ${counts.habits} habits, ${counts.periods} active periods, ${counts.entries} entries, ${counts.settings} settings.`);

// ---- write to Postgres as the user
const sql = connect();
try {
  const [user] = await sql`select id from auth.users where lower(email) = lower(${values.email!})`;
  if (!user) throw new Error(`No Supabase account for ${values.email}. Sign up in the app first.`);

  const result = await sql.begin(async (t) => {
    await t.unsafe(ACT_AS_USER_SQL, [claimsFor(user.id)]);
    const tx: Tx = { query: async (text, params = []) => [...(await t.unsafe(text, params as never[]))] as never[] };
    const before = await getAll(tx);
    if ((before.habits.length || before.entries.length) && !values.replace) {
      throw new Error(`That account already has ${before.habits.length} habits and ${before.entries.length} entries. Re-run with --replace to overwrite them.`);
    }
    await importAll(tx, check.data);
    const after = await getAll(tx);
    const periods = after.habits.reduce((n, h) => n + h.periods.length, 0);
    if (after.habits.length !== data.habits.length || after.entries.length !== data.entries.length || periods !== counts.periods) {
      throw new Error('Row counts did not match after import; nothing was saved.');
    }
    return { after, periods };
  });
  console.log(`Imported into Supabase: ${result.after.habits.length} habits, ${result.periods} active periods, ${result.after.entries.length} entries. Counts verified.`);
} catch (err) {
  console.error(`Import failed (no changes saved): ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
