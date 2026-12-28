/** Reads the old local SQLite database into Tracky's export format. */
import { DatabaseSync } from 'node:sqlite';
import type { AppData, Habit } from '../shared/types.ts';

type Row = Record<string, any>;

/** SQLite stored UTC timestamps as "YYYY-MM-DD HH:MM:SS" (or ISO); return ISO. */
export function sqliteTime(v: unknown): string {
  const s = String(v ?? '').trim();
  if (!s) return new Date().toISOString();
  const iso = s.includes('T') ? s : s.replace(' ', 'T');
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`).toISOString();
}

export function readSqlite(file: string) {
  const lite = new DatabaseSync(file, { readOnly: true });
  try {
    const habitRows = lite.prepare('select * from habits order by sort_order, id').all() as Row[];
    const periodRows = lite.prepare('select * from habit_periods order by start_date, id').all() as Row[];
    const entryRows = lite.prepare('select * from entries order by date, habit_id').all() as Row[];
    const settingRows = lite.prepare('select key, value from settings').all() as Row[];

    const data: AppData = {
      habits: habitRows.map(
        (h): Habit => ({
          id: Number(h.id),
          name: h.name,
          category: h.category,
          description: h.description ?? '',
          trackingType: h.tracking_type,
          target: h.target == null ? null : Number(h.target),
          unit: h.unit ?? '',
          weight: Number(h.weight),
          threshold: Number(h.threshold),
          sortOrder: Number(h.sort_order),
          createdAt: sqliteTime(h.created_at),
          active: periodRows.some((p) => p.habit_id === h.id && p.end_date == null),
          periods: periodRows.filter((p) => p.habit_id === h.id).map((p) => ({ start: p.start_date, end: p.end_date ?? null })),
        }),
      ),
      entries: entryRows.map((e) => ({ habitId: Number(e.habit_id), date: e.date, value: Number(e.value), updatedAt: sqliteTime(e.updated_at) })),
      settings: Object.fromEntries(settingRows.map((s) => [s.key, JSON.parse(s.value)])) as AppData['settings'],
    };
    // No stored settings → leave the account's settings untouched.
    if (!settingRows.length) delete (data as Partial<AppData>).settings;
    return {
      data,
      counts: { habits: habitRows.length, periods: periodRows.length, entries: entryRows.length, settings: settingRows.length },
    };
  } finally {
    lite.close();
  }
}
