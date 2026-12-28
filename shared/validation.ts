/** Input validation shared by the API and the forms. */
import { isValidKey, type DateKey } from './dates.ts';
import { DEFAULT_SETTINGS, type Category, type Settings, type ThemePreference, type TrackingType } from './types.ts';

export type FieldErrors = Record<string, string>;
export type Result<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors };

export const LIMITS = {
  nameMax: 60,
  descriptionMax: 280,
  unitMax: 20,
  weightMin: 1,
  weightMax: 10,
  targetMax: 1_000_000_000,
} as const;

export interface HabitInput {
  name: string;
  category: Category;
  description: string;
  trackingType: TrackingType;
  target: number | null;
  unit: string;
  weight: number;
  threshold: number;
  startDate: DateKey;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

export function validateHabitInput(raw: unknown, today: DateKey): Result<HabitInput> {
  const errors: FieldErrors = {};
  const r = isObj(raw) ? raw : {};

  const name = str(r.name);
  if (!name) errors.name = 'Give the habit a name.';
  else if (name.length > LIMITS.nameMax) errors.name = `Keep the name under ${LIMITS.nameMax} characters.`;

  const category = r.category as Category;
  if (category !== 'do' && category !== 'dont') errors.category = 'Choose Do or Don\u2019t.';

  const description = str(r.description);
  if (description.length > LIMITS.descriptionMax) errors.description = `Keep the description under ${LIMITS.descriptionMax} characters.`;

  const trackingType = r.trackingType as TrackingType;
  if (trackingType !== 'boolean' && trackingType !== 'numeric') errors.trackingType = 'Choose a tracking type.';
  if (category === 'dont' && trackingType === 'numeric') {
    errors.trackingType = 'Don\u2019t habits are tracked as avoided / slipped.';
  }

  let target: number | null = null;
  let unit = str(r.unit);
  let threshold = 100;
  if (trackingType === 'numeric') {
    target = num(r.target);
    if (!Number.isFinite(target) || target <= 0) errors.target = 'Enter a target greater than 0.';
    else if (target > LIMITS.targetMax) errors.target = 'That target is too large.';
    if (unit.length > LIMITS.unitMax) errors.unit = `Keep the unit under ${LIMITS.unitMax} characters.`;
    threshold = r.threshold === undefined || r.threshold === null || r.threshold === '' ? 100 : num(r.threshold);
    if (!Number.isInteger(threshold) || threshold < 1 || threshold > 100) errors.threshold = 'Use a whole percentage from 1 to 100.';
  } else {
    unit = '';
  }

  const weight = num(r.weight ?? 1);
  if (!Number.isInteger(weight) || weight < LIMITS.weightMin || weight > LIMITS.weightMax) {
    errors.weight = `Use a whole number from ${LIMITS.weightMin} to ${LIMITS.weightMax}.`;
  }

  const startDate = str(r.startDate) || today;
  if (!isValidKey(startDate)) errors.startDate = 'Enter a valid date.';
  else if (startDate > today) errors.startDate = 'The start date can\u2019t be in the future.';

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name, category, description, trackingType, target, unit, weight, threshold, startDate } };
}

export function validateEntryValue(trackingType: TrackingType, raw: unknown): Result<number> {
  const value = num(raw);
  if (!Number.isFinite(value) || value < 0) return { ok: false, errors: { value: 'Enter a number of 0 or more.' } };
  if (value > LIMITS.targetMax) return { ok: false, errors: { value: 'That value is too large.' } };
  if (trackingType === 'boolean' && value !== 0 && value !== 1) return { ok: false, errors: { value: 'Use 1 (done) or 0 (missed).' } };
  return { ok: true, value };
}

export function validateSettings(raw: unknown, current: Settings, today: DateKey): Result<Settings> {
  const errors: FieldErrors = {};
  const r = isObj(raw) ? raw : {};
  const next: Settings = { ...current };

  if ('theme' in r) {
    const t = r.theme as ThemePreference;
    if (t === 'system' || t === 'light' || t === 'dark') next.theme = t;
    else errors.theme = 'Unknown theme.';
  }
  if ('streakThreshold' in r) {
    const v = num(r.streakThreshold);
    if (Number.isInteger(v) && v >= 1 && v <= 100) next.streakThreshold = v;
    else errors.streakThreshold = 'Use a whole score from 1 to 100.';
  }
  if ('journeyStart' in r) {
    const v = r.journeyStart;
    if (v === null || v === '') next.journeyStart = null;
    else if (!isValidKey(v)) errors.journeyStart = 'Enter a valid date.';
    else if (v > today) errors.journeyStart = 'The journey can\u2019t start in the future.';
    else next.journeyStart = v;
  }
  if ('weekStart' in r) {
    const v = num(r.weekStart);
    if (v === 0 || v === 1) next.weekStart = v;
    else errors.weekStart = 'Weeks start on Sunday or Monday.';
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: next };
}

/**
 * Turn stored setting values into a valid Settings object. Unknown or
 * invalid values fall back to the defaults, and values that were saved
 * JSON-encoded more than once (an early production bug) are unwrapped.
 */
export function normalizeSettings(stored: Record<string, unknown>): Settings {
  const unwrap = (v: unknown): unknown => {
    for (let i = 0; i < 8 && typeof v === 'string'; i++) {
      try {
        v = JSON.parse(v);
      } catch {
        break;
      }
    }
    return v;
  };
  const out: Settings = { ...DEFAULT_SETTINGS };
  const theme = unwrap(stored.theme);
  if (theme === 'system' || theme === 'light' || theme === 'dark') out.theme = theme;
  const threshold = unwrap(stored.streakThreshold);
  if (typeof threshold === 'number' && Number.isInteger(threshold) && threshold >= 1 && threshold <= 100) out.streakThreshold = threshold;
  const journey = unwrap(stored.journeyStart);
  if (journey === null || isValidKey(journey)) out.journeyStart = journey;
  const week = unwrap(stored.weekStart);
  if (week === 0 || week === 1) out.weekStart = week;
  return out;
}
