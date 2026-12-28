import { strict as assert } from 'node:assert';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server/app.ts';
import { addDays, todayKey } from '../shared/dates.ts';
import type { AppData, Habit } from '../shared/types.ts';
import { createTestDb, type TestDb } from './pg.ts';

const TZ = 'Asia/Kolkata';
const today = todayKey(TZ);
const ALICE = '00000000-0000-4000-8000-00000000a11c';
const BOB = '00000000-0000-4000-8000-0000000000b0';
// Stand-in for Supabase token verification: token "alice" → Alice's id.
const TOKENS: Record<string, string> = { alice: ALICE, bob: BOB };

let base = '';
let db: TestDb;
let close: () => Promise<void>;

async function call<T = any>(method: string, path: string, body?: unknown, token: string | null = 'alice'): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-timezone': TZ };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : (undefined as T) };
}

before(async () => {
  db = await createTestDb();
  await db.addUser(ALICE);
  await db.addUser(BOB);
  const server = createApp({ db, verifyToken: async (t) => TOKENS[t] ?? null }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  close = async () => {
    server.close();
    await db.close();
  };
});
after(() => close());

describe('auth', () => {
  it('health check needs no sign-in and reports the database', async () => {
    const r = await call('GET', '/health', undefined, null);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, database: 'ok' });
  });

  it('rejects requests without a valid token', async () => {
    assert.equal((await call('GET', '/state', undefined, null)).status, 401);
    assert.equal((await call('GET', '/state', undefined, 'forged')).status, 401);
    assert.equal((await call('POST', '/habits', { name: 'x' }, null)).status, 401);
    assert.equal((await call('GET', '/export.csv', undefined, null)).status, 401);
  });
});

describe('API', () => {
  let steps: Habit;
  let tea: Habit;

  it('starts empty', async () => {
    const { body } = await call<AppData>('GET', '/state');
    assert.deepEqual(body.habits, []);
    assert.equal(body.settings.streakThreshold, 75);
  });

  it('validates habit input', async () => {
    const r = await call('POST', '/habits', { name: '', category: 'do', trackingType: 'numeric', target: 0, weight: 20 });
    assert.equal(r.status, 422);
    assert.ok(r.body.fields.name && r.body.fields.target && r.body.fields.weight);
    const dont = await call('POST', '/habits', { name: 'Tea', category: 'dont', trackingType: 'numeric', target: 2, weight: 1 });
    assert.equal(dont.status, 422);
    const future = await call('POST', '/habits', { name: 'X', category: 'do', trackingType: 'boolean', weight: 1, startDate: addDays(today, 1) });
    assert.equal(future.status, 422);
    assert.ok(future.body.fields.startDate);
  });

  it('creates habits', async () => {
    const start = addDays(today, -10);
    const r1 = await call<Habit>('POST', '/habits', { name: '10K steps', category: 'do', trackingType: 'numeric', target: 10000, unit: 'steps', weight: 2, threshold: 80, startDate: start });
    assert.equal(r1.status, 201);
    steps = r1.body;
    assert.equal(steps.active, true);
    assert.deepEqual(steps.periods, [{ start, end: null }]);
    const r2 = await call<Habit>('POST', '/habits', { name: 'Quit tea', category: 'dont', trackingType: 'boolean', weight: 2, startDate: start });
    tea = r2.body;
  });

  it('upserts one entry per habit per day (no duplicates)', async () => {
    await call('PUT', '/entries', { habitId: steps.id, date: today, value: 4000 });
    const r = await call('PUT', '/entries', { habitId: steps.id, date: today, value: 8500 });
    assert.equal(r.status, 200);
    const { body } = await call<AppData>('GET', '/state');
    const mine = body.entries.filter((e) => e.habitId === steps.id && e.date === today);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].value, 8500);
  });

  it('rejects future dates, bad values and inactive days', async () => {
    assert.equal((await call('PUT', '/entries', { habitId: steps.id, date: addDays(today, 1), value: 1 })).status, 422);
    assert.equal((await call('PUT', '/entries', { habitId: tea.id, date: today, value: 0.5 })).status, 422);
    assert.equal((await call('PUT', '/entries', { habitId: steps.id, date: today, value: -1 })).status, 422);
    assert.equal((await call('PUT', '/entries', { habitId: steps.id, date: addDays(today, -30), value: 1 })).status, 422);
    assert.equal((await call('PUT', '/entries', { habitId: 9999, date: today, value: 1 })).status, 404);
  });

  it('edits and clears historical entries', async () => {
    const day = addDays(today, -3);
    await call('PUT', '/entries', { habitId: tea.id, date: day, value: 0 });
    await call('PUT', '/entries', { habitId: tea.id, date: day, value: 1 });
    let state = (await call<AppData>('GET', '/state')).body;
    assert.equal(state.entries.find((e) => e.habitId === tea.id && e.date === day)!.value, 1);
    assert.equal((await call('DELETE', `/entries?habitId=${tea.id}&date=${day}`)).status, 204);
    state = (await call<AppData>('GET', '/state')).body;
    assert.equal(state.entries.some((e) => e.habitId === tea.id && e.date === day), false);
  });

  it('blocks changing tracking type once entries exist', async () => {
    const r = await call('PUT', `/habits/${steps.id}`, { ...steps, trackingType: 'boolean' });
    assert.equal(r.status, 422);
    const ok = await call<Habit>('PUT', `/habits/${steps.id}`, { ...steps, startDate: steps.periods[0].start, weight: 3 });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.weight, 3);
  });

  it('deactivating preserves history; reactivating resumes', async () => {
    // steps is tracked today, so today stays counted
    const off = (await call<Habit>('POST', `/habits/${steps.id}/deactivate`)).body;
    assert.equal(off.active, false);
    assert.equal(off.periods[0].end, today);
    let state = (await call<AppData>('GET', '/state')).body;
    assert.ok(state.entries.some((e) => e.habitId === steps.id), 'entries kept');
    const on = (await call<Habit>('POST', `/habits/${steps.id}/activate`)).body;
    assert.equal(on.active, true);
    assert.equal(on.periods.length, 1, 're-opened the same period');

    // tea is not tracked today, so it stops counting from today
    const teaOff = (await call<Habit>('POST', `/habits/${tea.id}/deactivate`)).body;
    assert.equal(teaOff.periods[0].end, addDays(today, -1));
    state = (await call<AppData>('GET', '/state')).body;
    assert.equal((await call('PUT', '/entries', { habitId: tea.id, date: today, value: 1 })).status, 422);
    await call('POST', `/habits/${tea.id}/activate`);
  });

  it('validates and saves settings', async () => {
    assert.equal((await call('PUT', '/settings', { streakThreshold: 0 })).status, 422);
    assert.equal((await call('PUT', '/settings', { journeyStart: addDays(today, 2) })).status, 422);
    const r = await call('PUT', '/settings', { streakThreshold: 80, theme: 'dark', weekStart: 0 });
    assert.equal(r.status, 200);
    assert.equal(r.body.streakThreshold, 80);
    assert.equal(r.body.theme, 'dark');
  });

  it('exports, imports and resets', async () => {
    const exp = (await call<AppData>('GET', '/export')).body;
    assert.equal(exp.habits.length, 2);
    const csv = await fetch(base + '/export.csv', { headers: { authorization: 'Bearer alice' } }).then((r) => r.text());
    assert.match(csv, /^date,habit,category/);
    assert.match(csv, /10K steps/);

    assert.equal((await call('POST', '/reset', { confirm: 'nope' })).status, 400);
    const reset = (await call<AppData>('POST', '/reset', { confirm: 'RESET' })).body;
    assert.equal(reset.habits.length, 0);
    assert.equal(reset.entries.length, 0);

    assert.equal((await call('POST', '/import', { habits: 'x' })).status, 422);
    const imported = (await call<AppData>('POST', '/import', exp)).body;
    assert.equal(imported.habits.length, 2);
    assert.equal(imported.entries.length, exp.entries.length);
    assert.equal(imported.settings.streakThreshold, 80);
  });

  it('deletes a habit with its entries', async () => {
    const { habits } = (await call<AppData>('GET', '/state')).body;
    assert.equal((await call('DELETE', `/habits/${habits[0].id}`)).status, 204);
    const state = (await call<AppData>('GET', '/state')).body;
    assert.equal(state.habits.length, 1);
    assert.equal(state.entries.some((e) => e.habitId === habits[0].id), false);
  });
});

describe('per-user isolation', () => {
  let bobHabit: Habit;

  it("each user only sees their own data", async () => {
    const created = await call<Habit>('POST', '/habits', { name: 'Read', category: 'do', trackingType: 'boolean', weight: 1 }, 'bob');
    assert.equal(created.status, 201);
    bobHabit = created.body;
    await call('PUT', '/entries', { habitId: bobHabit.id, date: today, value: 1 }, 'bob');
    await call('PUT', '/settings', { streakThreshold: 60 }, 'bob');

    const bob = (await call<AppData>('GET', '/state', undefined, 'bob')).body;
    assert.deepEqual(bob.habits.map((h) => h.name), ['Read']);
    assert.equal(bob.settings.streakThreshold, 60);

    const alice = (await call<AppData>('GET', '/state')).body;
    assert.equal(alice.habits.some((h) => h.id === bobHabit.id), false);
    assert.equal(alice.entries.some((e) => e.habitId === bobHabit.id), false);
    assert.equal(alice.settings.streakThreshold, 80);
  });

  it("another user's habit is invisible to every route", async () => {
    const id = bobHabit.id;
    assert.equal((await call('PUT', `/habits/${id}`, { ...bobHabit, startDate: today })).status, 404);
    assert.equal((await call('POST', `/habits/${id}/deactivate`)).status, 404);
    assert.equal((await call('DELETE', `/habits/${id}`)).status, 404);
    assert.equal((await call('PUT', '/entries', { habitId: id, date: today, value: 0 })).status, 404);
    assert.equal((await call('DELETE', `/entries?habitId=${id}&date=${today}`)).status, 404);
    await call('PUT', '/habit-order', { ids: [id] });
    const bob = (await call<AppData>('GET', '/state', undefined, 'bob')).body;
    assert.equal(bob.habits[0].sortOrder, bobHabit.sortOrder, 'reorder by another user changed nothing');
    assert.equal(bob.entries[0].value, 1);
  });

  it("reset and import only touch the caller's rows", async () => {
    await call('POST', '/reset', { confirm: 'RESET' });
    const bob = (await call<AppData>('GET', '/state', undefined, 'bob')).body;
    assert.equal(bob.habits.length, 1);
    assert.equal(bob.entries.length, 1);
  });
});

describe('settings storage', () => {
  it('stores settings as real JSON values (not double-encoded strings)', async () => {
    await call('PUT', '/settings', { weekStart: 1, streakThreshold: 70, journeyStart: null, theme: 'light' }, 'bob');
    await call('PUT', '/settings', { theme: 'dark' }, 'bob');
    const rows = await db.asUser(BOB, (tx) => tx.query<{ key: string; t: string }>('select key, jsonb_typeof(value) as t from user_settings order by key'));
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.key, r.t])), { journeyStart: 'null', streakThreshold: 'number', theme: 'string', weekStart: 'number' });
    const s = (await call('GET', '/settings', undefined, 'bob')).body;
    assert.deepEqual(s, { theme: 'dark', streakThreshold: 70, journeyStart: null, weekStart: 1 });
  });

  it('repairs settings saved double-encoded by the earlier bug', async () => {
    await db.asUser(BOB, async (tx) => {
      await tx.query('delete from user_settings');
      // What the buggy version left behind after a few saves.
      await tx.query(`insert into user_settings (key, value) values
        ('weekStart', to_jsonb('"\\"1\\""'::text)), ('journeyStart', to_jsonb('"null"'::text)),
        ('streakThreshold', to_jsonb('"75"'::text)), ('theme', to_jsonb('"light"'::text))`);
    });
    const s = (await call('GET', '/settings', undefined, 'bob')).body;
    assert.deepEqual(s, { theme: 'light', streakThreshold: 75, journeyStart: null, weekStart: 1 });
    // The next save rewrites every key cleanly.
    await call('PUT', '/settings', { weekStart: 0 }, 'bob');
    const rows = await db.asUser(BOB, (tx) => tx.query<{ key: string; t: string }>('select key, jsonb_typeof(value) as t from user_settings order by key'));
    assert.deepEqual(rows.map((r) => r.t), ['null', 'number', 'string', 'number']);
  });

  it('falls back to defaults for invalid stored values', async () => {
    await db.asUser(BOB, async (tx) => {
      await tx.query('delete from user_settings');
      await tx.query(`insert into user_settings (key, value) values ('weekStart', '7'), ('journeyStart', '"not-a-date"'), ('streakThreshold', '500'), ('theme', '"neon"')`);
    });
    const s = (await call('GET', '/settings', undefined, 'bob')).body;
    assert.deepEqual(s, { theme: 'system', streakThreshold: 75, journeyStart: null, weekStart: 1 });
  });
});

describe('database rules (row level security and constraints)', () => {
  const asAlice = <T>(fn: (q: (sql: string, p?: unknown[]) => Promise<any[]>) => Promise<T>) => db.asUser(ALICE, (tx) => fn(tx.query));

  it('cannot write rows owned by someone else', async () => {
    await assert.rejects(
      asAlice((q) => q(`insert into habits (user_id, name, category, tracking_type) values ($1, 'spoof', 'do', 'boolean')`, [BOB])),
      /row-level security/,
    );
  });

  it("cannot attach entries to another user's habit", async () => {
    const [bobHabit] = await db.asUser(BOB, (tx) => tx.query<{ id: number }>('select id from habits'));
    await assert.rejects(asAlice((q) => q(`insert into entries (habit_id, date, value) values ($1, $2, 1)`, [bobHabit.id, today])));
  });

  it('signed-out (anon) role has no table access', async () => {
    await assert.rejects(
      db.pg.transaction(async (tx) => {
        await tx.query(`set local role anon`);
        await tx.query('select * from habits');
      }),
      /permission denied/,
    );
  });

  it('prevents duplicate daily records and invalid values', async () => {
    const [h] = await asAlice((q) => q(`insert into habits (name, category, tracking_type) values ('Run', 'do', 'boolean') returning id`));
    await asAlice((q) => q('insert into entries (habit_id, date, value) values ($1, $2, 1)', [h.id, today]));
    await assert.rejects(asAlice((q) => q('insert into entries (habit_id, date, value) values ($1, $2, 0)', [h.id, today])), /entries_habit_date_key/);
    await assert.rejects(asAlice((q) => q('insert into entries (habit_id, date, value) values ($1, $2, -1)', [h.id, addDays(today, -1)])), /check/);
    await assert.rejects(asAlice((q) => q(`insert into habits (name, category, tracking_type, target) values ('Tea', 'dont', 'numeric', 2)`)), /habits_dont_is_boolean/);
    await assert.rejects(asAlice((q) => q(`insert into habits (name, category, tracking_type) values ('Steps', 'do', 'numeric')`)), /habits_numeric_has_target/);
    await assert.rejects(asAlice((q) => q(`insert into habits (name, category, tracking_type, weight) values ('W', 'do', 'boolean', 11)`)), /check/);
    await assert.rejects(
      asAlice((q) => q('insert into habit_periods (habit_id, start_date, end_date) values ($1, $2, $3)', [h.id, today, addDays(today, -1)])),
      /habit_periods_range/,
    );
  });

  it('keeps calendar dates exact regardless of server timezone', async () => {
    const rows = await asAlice((q) => q(`select date::text as d from entries where date = $1`, [today]));
    assert.equal(rows[0].d, today);
  });
});
