/**
 * Daily completion and scoring rules. Pure functions only — the dashboard,
 * calendars and analytics all go through these so numbers always agree.
 */
import type { DateKey } from './dates.ts';
import type { DayStatus, Entry, Habit, Settings } from './types.ts';

// ---------------------------------------------------------------- entries

export type EntryIndex = Map<string, Entry>;

export const entryKey = (habitId: number, date: DateKey) => `${habitId}|${date}`;

export function buildEntryIndex(entries: readonly Entry[]): EntryIndex {
  const index: EntryIndex = new Map();
  for (const e of entries) index.set(entryKey(e.habitId, e.date), e);
  return index;
}

// ------------------------------------------------------------ applicability

/** Was the habit active (not paused / not yet created) on this day? */
export function isActiveOn(habit: Habit, date: DateKey): boolean {
  return habit.periods.some((p) => p.start <= date && (p.end === null || date <= p.end));
}

/** Does the habit count towards the score of this day? */
export function isApplicable(habit: Habit, date: DateKey, settings: Settings): boolean {
  if (settings.journeyStart && date < settings.journeyStart) return false;
  return isActiveOn(habit, date);
}

/** First day the habit counts, honouring the journey start date. */
export function firstApplicableDate(habit: Habit, settings: Settings): DateKey | null {
  if (habit.periods.length === 0) return null;
  let first = habit.periods.reduce((min, p) => (p.start < min ? p.start : min), habit.periods[0].start);
  if (settings.journeyStart && first < settings.journeyStart) {
    // Find the first active day on/after the journey start.
    const js = settings.journeyStart;
    const candidates = habit.periods
      .filter((p) => p.end === null || p.end >= js)
      .map((p) => (p.start < js ? js : p.start));
    if (candidates.length === 0) return null;
    first = candidates.reduce((a, b) => (a < b ? a : b));
  }
  return first;
}

// ------------------------------------------------------------- completion

/** Completion percentage (0–100) for a tracked value. */
export function completionPct(habit: Habit, value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (habit.trackingType === 'numeric') {
    if (!habit.target || habit.target <= 0) return 0;
    return Math.min((value / habit.target) * 100, 100);
  }
  // Boolean "Do" (done) and "Don't" (successfully avoided) habits.
  return value >= 1 ? 100 : 0;
}

/** Percentage a day needs to count as a success (streak day). */
export function successThreshold(habit: Habit): number {
  return habit.trackingType === 'numeric' ? habit.threshold : 100;
}

export function statusFromValue(habit: Habit, value: number): Exclude<DayStatus, 'pending'> {
  const pct = completionPct(habit, value);
  if (pct >= successThreshold(habit) - 1e-9) return 'completed';
  if (pct > 0) return 'partial';
  return 'missed';
}

export interface HabitDayState {
  habit: Habit;
  entry: Entry | null;
  /** null while pending (today, untracked) — excluded from the score */
  pct: number | null;
  status: DayStatus;
  /** true when the day counts as a successful streak day */
  success: boolean;
  /** true for a past day that was never tracked (counted as missed) */
  untracked: boolean;
}

/**
 * The state of one habit on one day. Returns null for future days, which are
 * never scored or treated as missed.
 */
export function habitDayState(
  habit: Habit,
  entry: Entry | null | undefined,
  date: DateKey,
  today: DateKey,
): HabitDayState | null {
  if (date > today) return null;
  if (entry) {
    const status = statusFromValue(habit, entry.value);
    return { habit, entry, pct: completionPct(habit, entry.value), status, success: status === 'completed', untracked: false };
  }
  if (date === today) {
    // The day is not over: an untracked habit is pending, not missed.
    return { habit, entry: null, pct: null, status: 'pending', success: false, untracked: false };
  }
  return { habit, entry: null, pct: 0, status: 'missed', success: false, untracked: true };
}

// ----------------------------------------------------------------- scoring

/** Weighted average of completion percentages. null when nothing is scored. */
export function weightedScore(items: readonly { pct: number | null; weight: number }[]): number | null {
  let sum = 0;
  let weights = 0;
  for (const { pct, weight } of items) {
    if (pct === null || weight <= 0) continue;
    sum += pct * weight;
    weights += weight;
  }
  if (weights === 0) return null;
  return Math.max(0, Math.min(100, sum / weights));
}

export const roundScore = (score: number) => Math.round(score * 10) / 10;

export type ScoreCategoryKey = 'excellent' | 'great' | 'average' | 'needs-improvement' | 'poor';

export function scoreCategory(score: number): { key: ScoreCategoryKey; label: string } {
  const s = roundScore(score);
  if (s >= 90) return { key: 'excellent', label: 'Excellent' };
  if (s >= 75) return { key: 'great', label: 'Great' };
  if (s >= 50) return { key: 'average', label: 'Average' };
  if (s >= 25) return { key: 'needs-improvement', label: 'Needs Improvement' };
  return { key: 'poor', label: 'Poor' };
}

export interface DaySummary {
  date: DateKey;
  /** Weighted score 0–100, or null when no habit has been scored yet. */
  score: number | null;
  /** false for today (the score may still change) */
  final: boolean;
  states: HabitDayState[];
  applicable: number;
  completed: number;
  partial: number;
  missed: number;
  pending: number;
  /** completed / applicable × 100 (null if no applicable habits) */
  completionRate: number | null;
}

/**
 * Score one day using only the habits that applied on that day.
 * Past untracked habits count as missed (0%); today's untracked habits are
 * pending and left out, so an unfinished day is never scored as zero.
 */
export function summarizeDay(
  habits: readonly Habit[],
  index: EntryIndex,
  date: DateKey,
  today: DateKey,
  settings: Settings,
): DaySummary {
  const states: HabitDayState[] = [];
  for (const habit of habits) {
    if (!isApplicable(habit, date, settings)) continue;
    const state = habitDayState(habit, index.get(entryKey(habit.id, date)), date, today);
    if (state) states.push(state);
  }
  const count = (s: DayStatus) => states.filter((x) => x.status === s).length;
  const completed = count('completed');
  return {
    date,
    score: weightedScore(states.map((s) => ({ pct: s.pct, weight: s.habit.weight }))),
    final: date < today,
    states,
    applicable: states.length,
    completed,
    partial: count('partial'),
    missed: count('missed'),
    pending: count('pending'),
    completionRate: states.length ? (completed / states.length) * 100 : null,
  };
}
