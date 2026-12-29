import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server/app.ts';
import { LOCAL_TOKEN, localOptions } from '../server/config.ts';
import { toSqlite } from '../server/sqlite.ts';
import { addDays, todayKey } from '../shared/dates.ts';
import type { AppData, Habit } from '../shared/types.ts';

const TZ = 'Asia/Kolkata';
const today = todayKey(TZ);
const dir = mkdtempSync(join(tmpdir(), 'tracky-local-'));
const file = join(dir, 'tracky.db');

let base = '';
let close: () => Promise<void>;

async function call<T = any>(method: string, path: string, body?: unknown, token: string | null = LOCAL_TOKEN): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-timezone': TZ };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : (undefined as T) };
}

before(async () => {
  const options = localOptions(file);
  const server = createApp(options).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  close = async () => {
    server.close();
    await options.db.close();
  };
});
after(async () => {
  await close();
  rmSync(dir, { recursive: true, force: true });
});

describe('toSqlite', () => {
  it('rewrites the Postgres-only bits of repo.ts queries', () => {
    assert.equal(toSqlite('select date::text as date from entries where habit_id = $1 and date = $2'), 'select date as date from entries where habit_id = ?1 and date = ?2');
    assert.equal(toSqlite('select count(*)::int as n from entries'), 'select count(*) as n from entries');
    assert.match(toSqlite('values ($1, now())'), /^values \(\?1, strftime\(/);
    assert.equal(
      toSqlite('insert into user_settings (key, value) values ($1, $2::text::jsonb) on conflict (user_id, key) do update set value = excluded.value'),
      'insert into settings (key, value) values (?1, ?2) on conflict (key) do update set value = excluded.value',
    );
  });
});

describe('local API on SQLite', () => {
  let steps: Habit;
  let tea: Habit;

  it('needs the local token, and the health check needs none', async () => {
    assert.deepEqual((await call('GET', '/health', undefined, null)).body, { ok: true, database: 'ok' });
    assert.equal((await call('GET', '/state', undefined, null)).status, 401);
    assert.equal((await call('GET', '/state', undefined, 'forged')).status, 401);
  });

  it('starts empty', async () => {
    const r = await call<AppData>('GET', '/state');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.habits, []);
    assert.deepEqual(r.body.entries, []);
  });

  it('creates habits with a start date and timestamps', async () => {
    const start = addDays(today, -5);
    let r = await call<Habit>('POST', '/habits', { name: 'Walk', category: 'do', trackingType: 'numeric', target: 8000, unit: 'steps', weight: 2, startDate: start });
    assert.equal(r.status, 201);
    steps = r.body;
    assert.deepEqual(steps.periods, [{ start, end: null }]);
    assert.equal(steps.active, true);
    assert.ok(!Number.isNaN(Date.parse(steps.createdAt)));
    r = await call<Habit>('POST', '/habits', { name: 'No tea', category: 'dont', trackingType: 'boolean', weight: 1, startDate: start });
    tea = r.body;
    assert.equal(tea.sortOrder, 1);
  });

  it('rejects invalid input', async () => {
    assert.equal((await call('POST', '/habits', { name: '', category: 'do', trackingType: 'boolean', weight: 1 })).status, 422);
  });

  it('upserts and clears entries', async () => {
    const y = addDays(today, -1);
    let r = await call('PUT', '/entries', { habitId: steps.id, date: y, value: 5000 });
    assert.equal(r.status, 200);
    assert.equal(r.body.value, 5000);
    r = await call('PUT', '/entries', { habitId: steps.id, date: y, value: 9000 });
    assert.equal(r.body.value, 9000);
    await call('PUT', '/entries', { habitId: tea.id, date: y, value: 1 });
    let state = (await call<AppData>('GET', '/state')).body;
    assert.equal(state.entries.length, 2);
    assert.equal((await call('DELETE', `/entries?habitId=${tea.id}&date=${y}`)).status, 204);
    state = (await call<AppData>('GET', '/state')).body;
    assert.deepEqual(state.entries.map((e) => [e.habitId, e.date, e.value]), [[steps.id, y, 9000]]);
  });

  it('deactivates and reactivates', async () => {
    let r = await call<Habit>('POST', `/habits/${tea.id}/deactivate`);
    assert.equal(r.body.active, false);
    assert.deepEqual(r.body.periods, [{ start: addDays(today, -5), end: addDays(today, -1) }]);
    r = await call<Habit>('POST', `/habits/${tea.id}/activate`);
    assert.equal(r.body.active, true);
    assert.deepEqual(r.body.periods, [{ start: addDays(today, -5), end: null }]);
  });

  it('reorders habits', async () => {
    const r = await call<Habit[]>('PUT', '/habit-order', { ids: [tea.id, steps.id] });
    assert.deepEqual(r.body.map((h) => h.id), [tea.id, steps.id]);
  });

  it('saves settings', async () => {
    const r = await call('PUT', '/settings', { theme: 'dark', streakThreshold: 70 });
    assert.equal(r.status, 200);
    assert.equal(r.body.theme, 'dark');
    assert.equal((await call('GET', '/settings')).body.streakThreshold, 70);
    assert.equal((await call('PUT', '/settings', { theme: 'light' })).body.theme, 'light');
  });

  it('exports, imports and resets', async () => {
    const exported = (await call<AppData>('GET', '/export')).body;
    assert.equal(exported.habits.length, 2);
    assert.equal((await call('POST', '/reset', { confirm: 'RESET' })).body.habits.length, 0);
    const r = await call<AppData>('POST', '/import', exported);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.habits.map((h) => h.name), ['No tea', 'Walk']);
    assert.equal(r.body.entries.length, 1);
    assert.equal(r.body.entries[0].value, 9000);
    assert.equal(r.body.settings.theme, 'light');
  });

  it('deleting a habit removes its periods and entries', async () => {
    const walk = (await call<AppData>('GET', '/state')).body.habits.find((h) => h.name === 'Walk')!;
    assert.equal((await call('DELETE', `/habits/${walk.id}`)).status, 204);
    assert.equal((await call('DELETE', `/habits/${walk.id}`)).status, 404);
    const lite = new DatabaseSync(file, { readOnly: true });
    try {
      assert.equal((lite.prepare('select count(*) n from entries').get() as { n: number }).n, 0);
      assert.equal((lite.prepare('select count(*) n from habit_periods where habit_id = ?').get(walk.id) as { n: number }).n, 0);
    } finally {
      lite.close();
    }
  });
});
