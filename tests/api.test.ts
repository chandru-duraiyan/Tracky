import { strict as assert } from 'node:assert';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server/app.ts';
import { openDb } from '../server/db.ts';
import { addDays, todayKey } from '../shared/dates.ts';
import type { AppData, Habit } from '../shared/types.ts';

const TZ = 'Asia/Kolkata';
const today = todayKey(TZ);
let base = '';
let close: () => void;

async function call<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-timezone': TZ },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : (undefined as T) };
}

before(async () => {
  const db = openDb(':memory:');
  const server = createApp(db).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  close = () => {
    server.close();
    db.close();
  };
});
after(() => close());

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
    const csv = await fetch(base + '/export.csv').then((r) => r.text());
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
