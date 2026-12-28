/** Data access. All writes are validated in app.ts before reaching here. */
import { addDays, isValidKey, type DateKey } from '../shared/dates.ts';
import { DEFAULT_SETTINGS, type ActivePeriod, type AppData, type Entry, type Habit, type Settings } from '../shared/types.ts';
import type { HabitInput } from '../shared/validation.ts';
import { transaction, type Db } from './db.ts';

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
  created_at: string;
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
  updated_at: string;
}

const now = () => new Date().toISOString();

function toHabit(row: HabitRow, periods: ActivePeriod[]): Habit {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    description: row.description,
    trackingType: row.tracking_type,
    target: row.target,
    unit: row.unit,
    weight: row.weight,
    threshold: row.threshold,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    active: periods.some((p) => p.end === null),
    periods,
  };
}

const toEntry = (r: EntryRow): Entry => ({ habitId: r.habit_id, date: r.date, value: r.value, updatedAt: r.updated_at });

function periodsByHabit(db: Db, habitId?: number): Map<number, ActivePeriod[]> {
  const rows = (
    habitId === undefined
      ? db.prepare('SELECT * FROM habit_periods ORDER BY start_date, id').all()
      : db.prepare('SELECT * FROM habit_periods WHERE habit_id = ? ORDER BY start_date, id').all(habitId)
  ) as unknown as PeriodRow[];
  const map = new Map<number, ActivePeriod[]>();
  for (const r of rows) {
    const list = map.get(r.habit_id) ?? [];
    list.push({ start: r.start_date, end: r.end_date });
    map.set(r.habit_id, list);
  }
  return map;
}

// ------------------------------------------------------------------ habits

export function listHabits(db: Db): Habit[] {
  const rows = db.prepare('SELECT * FROM habits ORDER BY sort_order, id').all() as unknown as HabitRow[];
  const periods = periodsByHabit(db);
  return rows.map((r) => toHabit(r, periods.get(r.id) ?? []));
}

export function getHabit(db: Db, id: number): Habit | null {
  const row = db.prepare('SELECT * FROM habits WHERE id = ?').get(id) as unknown as HabitRow | undefined;
  if (!row) return null;
  return toHabit(row, periodsByHabit(db, id).get(id) ?? []);
}

export function createHabit(db: Db, input: HabitInput): Habit {
  const id = transaction(db, () => {
    const { next } = db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM habits').get() as { next: number };
    const result = db
      .prepare(
        `INSERT INTO habits (name, category, description, tracking_type, target, unit, weight, threshold, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.name, input.category, input.description, input.trackingType, input.target, input.unit, input.weight, input.threshold, next, now());
    const habitId = Number(result.lastInsertRowid);
    db.prepare('INSERT INTO habit_periods (habit_id, start_date, end_date) VALUES (?, ?, NULL)').run(habitId, input.startDate);
    return habitId;
  });
  return getHabit(db, id)!;
}

export function countEntries(db: Db, habitId: number): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM entries WHERE habit_id = ?').get(habitId) as { n: number }).n;
}

/** Update fields; startDate moves the start of the first active period. */
export function updateHabit(db: Db, id: number, input: HabitInput): Habit {
  transaction(db, () => {
    db.prepare(
      `UPDATE habits SET name = ?, category = ?, description = ?, tracking_type = ?, target = ?, unit = ?, weight = ?, threshold = ?
       WHERE id = ?`,
    ).run(input.name, input.category, input.description, input.trackingType, input.target, input.unit, input.weight, input.threshold, id);
    const first = db.prepare('SELECT * FROM habit_periods WHERE habit_id = ? ORDER BY start_date, id LIMIT 1').get(id) as unknown as
      | PeriodRow
      | undefined;
    if (first) db.prepare('UPDATE habit_periods SET start_date = ? WHERE id = ?').run(input.startDate, first.id);
    else db.prepare('INSERT INTO habit_periods (habit_id, start_date, end_date) VALUES (?, ?, NULL)').run(id, input.startDate);
  });
  return getHabit(db, id)!;
}

/**
 * Deactivate: close the open period. If today is already tracked, today
 * stays counted; otherwise the habit stops counting from today.
 */
export function deactivateHabit(db: Db, id: number, today: DateKey): Habit {
  transaction(db, () => {
    const open = db.prepare('SELECT * FROM habit_periods WHERE habit_id = ? AND end_date IS NULL').get(id) as unknown as PeriodRow | undefined;
    if (!open) return;
    const trackedToday = db.prepare('SELECT 1 FROM entries WHERE habit_id = ? AND date = ?').get(id, today);
    const end = trackedToday ? today : addDays(today, -1);
    if (end < open.start_date) db.prepare('DELETE FROM habit_periods WHERE id = ?').run(open.id);
    else db.prepare('UPDATE habit_periods SET end_date = ? WHERE id = ?').run(end, open.id);
  });
  return getHabit(db, id)!;
}

/** Reactivate from today (re-opening the last period if it ended yesterday or today). */
export function activateHabit(db: Db, id: number, today: DateKey): Habit {
  transaction(db, () => {
    const open = db.prepare('SELECT 1 FROM habit_periods WHERE habit_id = ? AND end_date IS NULL').get(id);
    if (open) return;
    const last = db.prepare('SELECT * FROM habit_periods WHERE habit_id = ? ORDER BY end_date DESC, id DESC LIMIT 1').get(id) as unknown as
      | PeriodRow
      | undefined;
    if (last && last.end_date && last.end_date >= addDays(today, -1)) {
      db.prepare('UPDATE habit_periods SET end_date = NULL WHERE id = ?').run(last.id);
    } else {
      db.prepare('INSERT INTO habit_periods (habit_id, start_date, end_date) VALUES (?, ?, NULL)').run(id, today);
    }
  });
  return getHabit(db, id)!;
}

export function deleteHabit(db: Db, id: number): boolean {
  return db.prepare('DELETE FROM habits WHERE id = ?').run(id).changes > 0;
}

export function reorderHabits(db: Db, ids: number[]) {
  transaction(db, () => {
    const stmt = db.prepare('UPDATE habits SET sort_order = ? WHERE id = ?');
    ids.forEach((id, i) => stmt.run(i, id));
  });
}

// ----------------------------------------------------------------- entries

export function listEntries(db: Db): Entry[] {
  return (db.prepare('SELECT habit_id, date, value, updated_at FROM entries ORDER BY date, habit_id').all() as unknown as EntryRow[]).map(toEntry);
}

/** Insert or replace the single entry for (habit, date). */
export function upsertEntry(db: Db, habitId: number, date: DateKey, value: number): Entry {
  const updatedAt = now();
  db.prepare(
    `INSERT INTO entries (habit_id, date, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (habit_id, date) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(habitId, date, value, updatedAt);
  return { habitId, date, value, updatedAt };
}

export function deleteEntry(db: Db, habitId: number, date: DateKey): boolean {
  return db.prepare('DELETE FROM entries WHERE habit_id = ? AND date = ?').run(habitId, date).changes > 0;
}

// ---------------------------------------------------------------- settings

export function getSettings(db: Db): Settings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as unknown as { key: string; value: string }[];
  const stored = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
  return { ...DEFAULT_SETTINGS, ...stored };
}

export function saveSettings(db: Db, settings: Settings): Settings {
  transaction(db, () => {
    const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');
    for (const [k, v] of Object.entries(settings)) stmt.run(k, JSON.stringify(v));
  });
  return getSettings(db);
}

// ------------------------------------------------------- export / import

export function getAll(db: Db): AppData {
  return { habits: listHabits(db), entries: listEntries(db), settings: getSettings(db) };
}

export function resetAll(db: Db) {
  transaction(db, () => {
    db.exec('DELETE FROM entries; DELETE FROM habit_periods; DELETE FROM habits; DELETE FROM settings;');
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('habits', 'habit_periods', 'entries');");
  });
}

/**
 * Replace everything with an export file. Validates structure strictly and
 * remaps habit ids; throws an Error with a readable message on bad input.
 */
export function importAll(db: Db, data: AppData) {
  transaction(db, () => {
    db.exec('DELETE FROM entries; DELETE FROM habit_periods; DELETE FROM habits;');
    const idMap = new Map<number, number>();
    const insHabit = db.prepare(
      `INSERT INTO habits (name, category, description, tracking_type, target, unit, weight, threshold, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insPeriod = db.prepare('INSERT INTO habit_periods (habit_id, start_date, end_date) VALUES (?, ?, ?)');
    data.habits.forEach((h, i) => {
      const r = insHabit.run(h.name, h.category, h.description ?? '', h.trackingType, h.target, h.unit ?? '', h.weight, h.threshold ?? 100, i, h.createdAt ?? now());
      const newId = Number(r.lastInsertRowid);
      idMap.set(h.id, newId);
      for (const p of h.periods) insPeriod.run(newId, p.start, p.end);
    });
    const insEntry = db.prepare('INSERT OR REPLACE INTO entries (habit_id, date, value, updated_at) VALUES (?, ?, ?, ?)');
    for (const e of data.entries) {
      const habitId = idMap.get(e.habitId);
      if (habitId === undefined) throw new Error(`Entry on ${e.date} refers to an unknown habit.`);
      insEntry.run(habitId, e.date, e.value, e.updatedAt ?? now());
    }
    if (data.settings) {
      db.exec('DELETE FROM settings');
      const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
      for (const [k, v] of Object.entries({ ...DEFAULT_SETTINGS, ...data.settings })) {
        if (k in DEFAULT_SETTINGS) stmt.run(k, JSON.stringify(v));
      }
    }
  });
}

/** Structural check for an import file (values are re-validated by SQL CHECKs too). */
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

