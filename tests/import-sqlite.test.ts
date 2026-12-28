import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, describe, it } from 'node:test';
import { checkImport, getAll, importAll } from '../server/repo.ts';
import { readSqlite, sqliteTime } from '../scripts/sqlite-data.ts';
import { createTestDb } from './pg.ts';

const dir = mkdtempSync(join(tmpdir(), 'tracky-import-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// The schema the SQLite version of Tracky used.
function makeLegacyDb(file: string) {
  const db = new DatabaseSync(file);
  db.exec(`
    create table habits (id integer primary key autoincrement, name text not null, category text not null, description text not null default '',
      tracking_type text not null, target real, unit text not null default '', weight integer not null, threshold integer not null default 100,
      sort_order integer not null default 0, created_at text not null default (datetime('now')));
    create table habit_periods (id integer primary key autoincrement, habit_id integer not null references habits(id) on delete cascade,
      start_date text not null, end_date text);
    create table entries (id integer primary key autoincrement, habit_id integer not null references habits(id) on delete cascade,
      date text not null, value real not null, updated_at text not null default (datetime('now')), unique (habit_id, date));
    create table settings (key text primary key, value text not null);
    insert into habits (id, name, category, tracking_type, target, unit, weight, threshold, sort_order, created_at)
      values (7, 'Walk 10,000 steps', 'do', 'numeric', 10000, 'steps', 2, 80, 0, '2026-12-01 05:30:00'),
             (9, 'No sugar', 'dont', 'boolean', null, '', 1, 100, 1, '2026-12-02 06:00:00');
    insert into habit_periods (habit_id, start_date, end_date) values (7, '2026-12-01', null), (9, '2026-12-02', '2026-12-10'), (9, '2026-12-20', null);
    insert into entries (habit_id, date, value, updated_at) values (7, '2026-12-28', 8200, '2026-12-28 10:00:00'), (9, '2026-12-05', 1, '2026-12-05 21:00:00');
    insert into settings (key, value) values ('streakThreshold', '70'), ('journeyStart', '"2026-12-01"');
  `);
  db.close();
}

describe('SQLite → Supabase import', () => {
  it('converts SQLite timestamps to ISO UTC', () => {
    assert.equal(sqliteTime('2026-12-28 10:00:00'), '2026-12-28T10:00:00.000Z');
    assert.equal(sqliteTime('2026-12-28T10:00:00.000Z'), '2026-12-28T10:00:00.000Z');
  });

  it('copies every habit, period, entry and setting without loss', async () => {
    const file = join(dir, 'legacy.db');
    makeLegacyDb(file);
    const { data, counts } = readSqlite(file);
    assert.deepEqual(counts, { habits: 2, periods: 3, entries: 2, settings: 2 });
    const check = checkImport(data);
    assert.ok(check.ok);

    const db = await createTestDb();
    const user = '00000000-0000-4000-8000-000000000001';
    await db.addUser(user);
    const out = await db.asUser(user, async (tx) => {
      await importAll(tx, check.ok ? check.data : data);
      return getAll(tx);
    });
    await db.close();

    assert.equal(out.habits.length, 2);
    const steps = out.habits.find((h) => h.name === 'Walk 10,000 steps')!;
    const sugar = out.habits.find((h) => h.name === 'No sugar')!;
    assert.equal(steps.target, 10000);
    assert.equal(steps.threshold, 80);
    assert.equal(steps.createdAt, '2026-12-01T05:30:00.000Z');
    assert.deepEqual(sugar.periods, [{ start: '2026-12-02', end: '2026-12-10' }, { start: '2026-12-20', end: null }]);
    assert.deepEqual(
      out.entries.map((e) => [e.habitId === steps.id ? 'steps' : 'sugar', e.date, e.value, e.updatedAt]),
      [
        ['sugar', '2026-12-05', 1, '2026-12-05T21:00:00.000Z'],
        ['steps', '2026-12-28', 8200, '2026-12-28T10:00:00.000Z'],
      ],
    );
    assert.equal(out.settings.streakThreshold, 70);
    assert.equal(out.settings.journeyStart, '2026-12-01');
  });
});
