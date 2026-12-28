/**
 * Calendar-date helpers.
 *
 * Every day is identified by a timezone-free key "YYYY-MM-DD" in the user's
 * local calendar. Arithmetic is done on UTC midnights so daylight-saving
 * shifts can never skip or repeat a day.
 */

export type DateKey = string;

const KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

const pad = (n: number) => String(n).padStart(2, '0');

export function toKey(year: number, month: number, day: number): DateKey {
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function parseKey(key: DateKey): { year: number; month: number; day: number } {
  const m = KEY_RE.exec(key);
  if (!m) throw new Error(`Invalid date key: ${key}`);
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

export function isValidKey(key: unknown): key is DateKey {
  if (typeof key !== 'string' || !KEY_RE.test(key)) return false;
  const { year, month, day } = parseKey(key);
  return fromUTC(Date.UTC(year, month - 1, day)) === key;
}

export function keyToUTC(key: DateKey): number {
  const { year, month, day } = parseKey(key);
  return Date.UTC(year, month - 1, day);
}

export function fromUTC(ms: number): DateKey {
  const d = new Date(ms);
  return toKey(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function addDays(key: DateKey, n: number): DateKey {
  return fromUTC(keyToUTC(key) + n * DAY_MS);
}

/** Whole days from a to b (positive when b is later). */
export function diffDays(a: DateKey, b: DateKey): number {
  return Math.round((keyToUTC(b) - keyToUTC(a)) / DAY_MS);
}

export function minKey(a: DateKey, b: DateKey): DateKey {
  return a <= b ? a : b;
}

export function maxKey(a: DateKey, b: DateKey): DateKey {
  return a >= b ? a : b;
}

/** 0 = Sunday … 6 = Saturday */
export function dayOfWeek(key: DateKey): number {
  return new Date(keyToUTC(key)).getUTCDay();
}

export function startOfWeek(key: DateKey, weekStart: number): DateKey {
  const offset = (dayOfWeek(key) - weekStart + 7) % 7;
  return addDays(key, -offset);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function startOfMonth(key: DateKey): DateKey {
  const { year, month } = parseKey(key);
  return toKey(year, month, 1);
}

export function endOfMonth(key: DateKey): DateKey {
  const { year, month } = parseKey(key);
  return toKey(year, month, daysInMonth(year, month));
}

export function addMonths(key: DateKey, n: number): DateKey {
  const { year, month, day } = parseKey(key);
  const total = year * 12 + (month - 1) + n;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return toKey(y, m, Math.min(day, daysInMonth(y, m)));
}

/** Inclusive list of days from `from` to `to`. Empty if from > to. */
export function eachDay(from: DateKey, to: DateKey): DateKey[] {
  const out: DateKey[] = [];
  for (let ms = keyToUTC(from), end = keyToUTC(to); ms <= end; ms += DAY_MS) out.push(fromUTC(ms));
  return out;
}

/** The current calendar date in an IANA timezone (defaults to the runtime's). */
export function todayKey(timeZone?: string, now: Date = new Date()): DateKey {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return toKey(get('year'), get('month'), get('day'));
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function formatKey(key: DateKey, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(new Date(keyToUTC(key)));
}
