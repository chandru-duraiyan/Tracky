/**
 * Data access. Every function runs inside a request transaction created by
 * `Db.asUser`. Live (Supabase Postgres), Row Level Security scopes all reads
 * and writes to the signed-in user and new rows get their user_id from
 * auth.uid(). Locally the same SQL runs on SQLite (sqlite.ts translates it),
 * so keep queries to plain SQL that both understand.
 * Input is validated in app.ts before reaching here.
 */
import { addDays, isValidKey, type DateKey } from '../shared/dates.ts';
import { DEFAULT_SETTINGS, type ActivePeriod, type AppData, type Entry, type Habit, type Settings } from '../shared/types.ts';
import { normalizeSettings, type HabitInput } from '../shared/validation.ts';
import type { Tx } from './db.ts';

interface HabitRow {
  id: number;
  name: string;
  category: Habit['category'];
  description: string;
  tracking_type: Habit['trackingType'];
  target: number | null;
  unit: string;
  weight: number;
  threshold: number;
  sort_order: number;
  created_at: string | Date;
}

interface PeriodRow {
  id: number;
  habit_id: number;
  start_date: string;
  end_date: string | null;
}

interface EntryRow {
  habit_id: number;
  date: string;
  value: number;
  updated_at: string | Date;
}

// Dates are selected as text ("YYYY-MM-DD") so no driver ever turns a
// calendar day into a timezone-shifted Date object.
const HABIT_COLS = 'id, name, category, description, tracking_type, target, unit, weight, threshold, sort_order, created_at';
const PERIOD_COLS = 'id, habit_id, start_date::text as start_date, end_date::text as end_date';
const ENTRY_COLS = 'habit_id, date::text as date, value, updated_at';

const iso = (v: string | Date) => (v instanceof Date ? v : new Date(v)).toISOString();
const num = (v: unknown) => (v == null ? null : Number(v));

function toHabit(row: HabitRow, periods: ActivePeriod[]): Habit {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    description: row.description,
    trackingType: row.tracking_type,
    target: num(row.target),
    unit: row.unit,
    weight: row.weight,
    threshold: row.threshold,
    sortOrder: row.sort_order,
    createdAt: iso(row.created_at),
    active: periods.some((p) => p.end === null),
    periods,
  };
}

const toEntry = (r: EntryRow): Entry => ({ habitId: r.habit_id, date: r.date, value: Number(r.value), updatedAt: iso(r.updated_at) });

async function periodsByHabit(tx: Tx, habitId?: number): Promise<Map<number, ActivePeriod[]>> {
  const rows =
    habitId === undefined
      ? await tx.query<PeriodRow>(`select ${PERIOD_COLS} from habit_periods order by start_date, id`)
      : await tx.query<PeriodRow>(`select ${PERIOD_COLS} from habit_periods where habit_id = $1 order by start_date, id`, [habitId]);
  const map = new Map<number, ActivePeriod[]>();
  for (const r of rows) {
    const list = map.get(r.habit_id) ?? [];
    list.push({ start: r.start_date, end: r.end_date });
    map.set(r.habit_id, list);
  }
  return map;
}

// ------------------------------------------------------------------ habits

export async function listHabits(tx: Tx): Promise<Habit[]> {
  const rows = await tx.query<HabitRow>(`select ${HABIT_COLS} from habits order by sort_order, id`);
  const periods = await periodsByHabit(tx);
  return rows.map((r) => toHabit(r, periods.get(r.id) ?? []));
}

export async function getHabit(tx: Tx, id: number): Promise<Habit | null> {
  const [row] = await tx.query<HabitRow>(`select ${HABIT_COLS} from habits where id = $1`, [id]);
  if (!row) return null;
  return toHabit(row, (await periodsByHabit(tx, id)).get(id) ?? []);
}

export async function createHabit(tx: Tx, input: HabitInput): Promise<Habit> {
  const [{ next }] = await tx.query<{ next: number }>('select (coalesce(max(sort_order), -1) + 1)::int as next from habits');
  const [{ id }] = await tx.query<{ id: number }>(
    `insert into habits (name, category, description, tracking_type, target, unit, weight, threshold, sort_order, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now()) returning id`,
    [input.name, input.category, input.description, input.trackingType, input.target, input.unit, input.weight, input.threshold, next],
  );
  await tx.query('insert into habit_periods (habit_id, start_date, end_date) values ($1, $2, null)', [id, input.startDate]);
  return (await getHabit(tx, id))!;
}

export async function countEntries(tx: Tx, habitId: number): Promise<number> {
  const [{ n }] = await tx.query<{ n: number }>('select count(*)::int as n from entries where habit_id = $1', [habitId]);
  return n;
}

/** Update fields; startDate moves the start of the first active period. */
export async function updateHabit(tx: Tx, id: number, input: HabitInput): Promise<Habit> {
  await tx.query(
    `update habits set name = $1, category = $2, description = $3, tracking_type = $4, target = $5, unit = $6, weight = $7, threshold = $8
     where id = $9`,
    [input.name, input.category, input.description, input.trackingType, input.target, input.unit, input.weight, input.threshold, id],
  );
  const [first] = await tx.query<PeriodRow>(`select ${PERIOD_COLS} from habit_periods where habit_id = $1 order by start_date, id limit 1`, [id]);
  if (first) await tx.query('update habit_periods set start_date = $1 where id = $2', [input.startDate, first.id]);
  else await tx.query('insert into habit_periods (habit_id, start_date, end_date) values ($1, $2, null)', [id, input.startDate]);
  return (await getHabit(tx, id))!;
}

/**
 * Deactivate: close the open period. If today is already tracked, today
 * stays counted; otherwise the habit stops counting from today.
 */
export async function deactivateHabit(tx: Tx, id: number, today: DateKey): Promise<Habit> {
  const [open] = await tx.query<PeriodRow>(`select ${PERIOD_COLS} from habit_periods where habit_id = $1 and end_date is null`, [id]);
  if (open) {
    const tracked = await tx.query('select 1 from entries where habit_id = $1 and date = $2', [id, today]);
    const end = tracked.length ? today : addDays(today, -1);
    if (end < open.start_date) await tx.query('delete from habit_periods where id = $1', [open.id]);
    else await tx.query('update habit_periods set end_date = $1 where id = $2', [end, open.id]);
  }
  return (await getHabit(tx, id))!;
}

/** Reactivate from today (re-opening the last period if it ended yesterday or today). */
export async function activateHabit(tx: Tx, id: number, today: DateKey): Promise<Habit> {
  const open = await tx.query('select 1 from habit_periods where habit_id = $1 and end_date is null', [id]);
  if (!open.length) {
    const [last] = await tx.query<PeriodRow>(
      `select ${PERIOD_COLS} from habit_periods where habit_id = $1 order by end_date desc nulls last, id desc limit 1`,
      [id],
    );
    if (last && last.end_date && last.end_date >= addDays(today, -1)) {
      await tx.query('update habit_periods set end_date = null where id = $1', [last.id]);
    } else {
      await tx.query('insert into habit_periods (habit_id, start_date, end_date) values ($1, $2, null)', [id, today]);
    }
  }
  return (await getHabit(tx, id))!;
}

export async function deleteHabit(tx: Tx, id: number): Promise<boolean> {
  return (await tx.query('delete from habits where id = $1 returning id', [id])).length > 0;
}

export async function reorderHabits(tx: Tx, ids: number[]) {
  for (const [i, id] of ids.entries()) await tx.query('update habits set sort_order = $1 where id = $2', [i, id]);
}

// ----------------------------------------------------------------- entries

export async function listEntries(tx: Tx): Promise<Entry[]> {
  return (await tx.query<EntryRow>(`select ${ENTRY_COLS} from entries order by date, habit_id`)).map(toEntry);
}

/** Insert or replace the single entry for (habit, date). */
export async function upsertEntry(tx: Tx, habitId: number, date: DateKey, value: number): Promise<Entry> {
  const [row] = await tx.query<EntryRow>(
    `insert into entries (habit_id, date, value, updated_at) values ($1, $2, $3, now())
     on conflict (habit_id, date) do update set value = excluded.value, updated_at = now()
     returning ${ENTRY_COLS}`,
    [habitId, date, value],
  );
  return toEntry(row);
}

export async function deleteEntry(tx: Tx, habitId: number, date: DateKey): Promise<boolean> {
  return (await tx.query('delete from entries where habit_id = $1 and date = $2 returning id', [habitId, date])).length > 0;
}

// ---------------------------------------------------------------- settings

export async function getSettings(tx: Tx): Promise<Settings> {
  const rows = await tx.query<{ key: string; value: string }>('select key, value::text as value from user_settings');
  return normalizeSettings(Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)])));
}

export async function saveSettings(tx: Tx, settings: Settings): Promise<Settings> {
  for (const [k, v] of Object.entries(settings)) {
    if (!(k in DEFAULT_SETTINGS)) continue;
    // Sent as text and parsed by Postgres: some drivers JSON-encode jsonb
    // parameters themselves, which would double-encode an already-encoded value.
    await tx.query(
      `insert into user_settings (key, value) values ($1, $2::text::jsonb)
       on conflict (user_id, key) do update set value = excluded.value`,
      [k, JSON.stringify(v)],
    );
  }
  return getSettings(tx);
}

// ------------------------------------------------------- export / import

export async function getAll(tx: Tx): Promise<AppData> {
  return { habits: await listHabits(tx), entries: await listEntries(tx), settings: await getSettings(tx) };
}

/** Delete the signed-in user's habits, entries and settings. */
export async function resetAll(tx: Tx) {
  await tx.query('delete from entries');
  await tx.query('delete from habit_periods');
  await tx.query('delete from habits');
  await tx.query('delete from user_settings');
}

/**
 * Replace the user's data with an export file (already checked by
 * checkImport). Habit ids are remapped; the database CHECK constraints are
 * the last line of defence and abort the whole import on bad values.
 */
export async function importAll(tx: Tx, data: AppData) {
  await tx.query('delete from entries');
  await tx.query('delete from habit_periods');
  await tx.query('delete from habits');
  const idMap = new Map<number, number>();
  for (const [i, h] of data.habits.entries()) {
    const [{ id }] = await tx.query<{ id: number }>(
      `insert into habits (name, category, description, tracking_type, target, unit, weight, threshold, sort_order, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10::timestamptz, now())) returning id`,
      [h.name, h.category, h.description ?? '', h.trackingType, h.target ?? null, h.unit ?? '', h.weight, h.threshold ?? 100, i, h.createdAt ?? null],
    );
    idMap.set(h.id, id);
    for (const p of h.periods) {
      await tx.query('insert into habit_periods (habit_id, start_date, end_date) values ($1, $2, $3)', [id, p.start, p.end]);
    }
  }
  for (const e of data.entries) {
    const habitId = idMap.get(e.habitId);
    if (habitId === undefined) throw new Error(`Entry on ${e.date} refers to an unknown habit.`);
    await tx.query(
      `insert into entries (habit_id, date, value, updated_at) values ($1, $2, $3, coalesce($4::timestamptz, now()))
       on conflict (habit_id, date) do update set value = excluded.value, updated_at = excluded.updated_at`,
      [habitId, e.date, e.value, e.updatedAt ?? null],
    );
  }
  if (data.settings) {
    await tx.query('delete from user_settings');
    await saveSettings(tx, normalizeSettings(data.settings as unknown as Record<string, unknown>));
  }
}

/** Structural check for an import file (values are re-checked by SQL constraints too). */
export function checkImport(raw: unknown): { ok: true; data: AppData } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (typeof raw !== 'object' || raw === null) return fail('The file is not a Tracky export.');
  const d = raw as Partial<AppData>;
  if (!Array.isArray(d.habits) || !Array.isArray(d.entries)) return fail('The file is missing habits or entries.');
  const ids = new Set<number>();
  for (const h of d.habits) {
    if (typeof h?.id !== 'number' || typeof h.name !== 'string' || !h.name.trim()) return fail('A habit is missing its id or name.');
    if (ids.has(h.id)) return fail(`Habit id ${h.id} appears twice.`);
    ids.add(h.id);
    if (h.category !== 'do' && h.category !== 'dont') return fail(`"${h.name}" has an unknown category.`);
    if (h.trackingType !== 'boolean' && h.trackingType !== 'numeric') return fail(`"${h.name}" has an unknown tracking type.`);
    if (h.trackingType === 'numeric' && !(typeof h.target === 'number' && h.target > 0)) return fail(`"${h.name}" needs a target.`);
    if (!Number.isInteger(h.weight) || h.weight < 1 || h.weight > 10) return fail(`"${h.name}" has an invalid weight.`);
    if (!Array.isArray(h.periods)) return fail(`"${h.name}" has no active periods.`);
    for (const p of h.periods) {
      if (!isValidKey(p?.start) || (p.end !== null && (!isValidKey(p.end) || p.end < p.start))) return fail(`"${h.name}" has an invalid active period.`);
    }
    if (h.periods.filter((p) => p.end === null).length > 1) return fail(`"${h.name}" has more than one open active period.`);
  }
  const seen = new Set<string>();
  for (const e of d.entries) {
    if (typeof e?.habitId !== 'number' || !isValidKey(e.date) || typeof e.value !== 'number' || !(e.value >= 0)) {
      return fail('An entry is malformed.');
    }
    const k = `${e.habitId}|${e.date}`;
    if (seen.has(k)) return fail(`Duplicate entry for habit ${e.habitId} on ${e.date}.`);
    seen.add(k);
  }
  return { ok: true, data: { habits: d.habits, entries: d.entries, settings: d.settings ?? DEFAULT_SETTINGS } };
}
