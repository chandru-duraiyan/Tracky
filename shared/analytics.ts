/**
 * Aggregations over daily summaries: weekly / monthly reports, trends and
 * habit rankings. Everything is derived from `summarizeDay` and
 * `habitStats`, so the dashboard and analytics never disagree.
 */
import { addDays, eachDay, endOfMonth, maxKey, minKey, parseKey, startOfWeek, toKey, type DateKey } from './dates.ts';
import { firstApplicableDate, summarizeDay, type DaySummary, type EntryIndex } from './scoring.ts';
import { habitStats, type DateRange, type HabitStats } from './streaks.ts';
import type { Habit, Settings } from './types.ts';

/** The first day any habit counts. null when there is nothing to track. */
export function trackingStart(habits: readonly Habit[], settings: Settings): DateKey | null {
  let first: DateKey | null = null;
  for (const h of habits) {
    const d = firstApplicableDate(h, settings);
    if (d && (!first || d < first)) first = d;
  }
  return first;
}

/** Summaries for every day from the tracking start until today. */
export function buildHistory(
  habits: readonly Habit[],
  index: EntryIndex,
  today: DateKey,
  settings: Settings,
): Map<DateKey, DaySummary> {
  const history = new Map<DateKey, DaySummary>();
  const start = trackingStart(habits, settings);
  if (!start || start > today) return history;
  for (const d of eachDay(start, today)) history.set(d, summarizeDay(habits, index, d, today, settings));
  return history;
}

export function averageScore(days: Iterable<DaySummary | undefined>): number | null {
  let sum = 0;
  let n = 0;
  for (const d of days) {
    if (d?.score == null) continue;
    sum += d.score;
    n += 1;
  }
  return n ? sum / n : null;
}

export function rangeSummaries(history: Map<DateKey, DaySummary>, from: DateKey, to: DateKey): DaySummary[] {
  const out: DaySummary[] = [];
  for (const d of eachDay(from, to)) {
    const s = history.get(d);
    if (s) out.push(s);
  }
  return out;
}

export interface PeriodReport {
  from: DateKey;
  to: DateKey;
  days: { date: DateKey; score: number | null; future: boolean; final: boolean }[];
  average: number | null;
  best: { date: DateKey; score: number } | null;
  worst: { date: DateKey; score: number } | null;
  /** Number of successful habit-days in the period */
  successfulHabits: number;
  scoredDays: number;
}

export function periodReport(history: Map<DateKey, DaySummary>, from: DateKey, to: DateKey, today: DateKey): PeriodReport {
  const days: PeriodReport['days'] = [];
  let best: PeriodReport['best'] = null;
  let worst: PeriodReport['worst'] = null;
  let successfulHabits = 0;
  let sum = 0;
  let scoredDays = 0;
  for (const date of eachDay(from, to)) {
    const s = history.get(date);
    const score = s?.score ?? null;
    days.push({ date, score, future: date > today, final: s?.final ?? date < today });
    if (!s) continue;
    successfulHabits += s.completed;
    if (score === null) continue;
    sum += score;
    scoredDays += 1;
    if (!best || score > best.score) best = { date, score };
    if (!worst || score < worst.score) worst = { date, score };
  }
  return { from, to, days, average: scoredDays ? sum / scoredDays : null, best, worst, successfulHabits, scoredDays };
}

export function weekReport(history: Map<DateKey, DaySummary>, ref: DateKey, today: DateKey, settings: Settings): PeriodReport {
  const from = startOfWeek(ref, settings.weekStart);
  return periodReport(history, from, addDays(from, 6), today);
}

export interface AverageBucket {
  label: string;
  from: DateKey;
  to: DateKey;
  average: number | null;
}

/** Average score for each of the last `count` weeks (oldest first). */
export function weeklyAverages(history: Map<DateKey, DaySummary>, today: DateKey, settings: Settings, count: number): AverageBucket[] {
  const thisWeek = startOfWeek(today, settings.weekStart);
  const out: AverageBucket[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const from = addDays(thisWeek, -7 * i);
    const to = addDays(from, 6);
    out.push({ label: from, from, to, average: averageScore(rangeSummaries(history, from, minKey(to, today))) });
  }
  return out;
}

/** Average score for each month of a year. */
export function monthlyAverages(history: Map<DateKey, DaySummary>, year: number): AverageBucket[] {
  const out: AverageBucket[] = [];
  for (let m = 1; m <= 12; m++) {
    const from = toKey(year, m, 1);
    const to = endOfMonth(from);
    out.push({ label: from, from, to, average: averageScore(rangeSummaries(history, from, to)) });
  }
  return out;
}

export interface HabitPerformance {
  habit: Habit;
  stats: HabitStats;
}

/** Habits ranked by completion rate within the range (best first). */
export function habitPerformance(
  habits: readonly Habit[],
  index: EntryIndex,
  today: DateKey,
  settings: Settings,
  range?: DateRange,
): HabitPerformance[] {
  return habits
    .map((habit) => ({ habit, stats: habitStats(habit, index, today, settings, range) }))
    .sort((a, b) => {
      const ra = a.stats.completionRate ?? -1;
      const rb = b.stats.completionRate ?? -1;
      return rb - ra || b.stats.successDays - a.stats.successDays || a.habit.name.localeCompare(b.habit.name);
    });
}

/** Clamp a calendar range to what has actually happened (start … today). */
export function elapsedRange(from: DateKey, to: DateKey, start: DateKey | null, today: DateKey): DateRange | null {
  if (!start) return null;
  const f = maxKey(from, start);
  const t = minKey(to, today);
  return f <= t ? { from: f, to: t } : null;
}

export function yearRange(year: number): DateRange {
  return { from: toKey(year, 1, 1), to: toKey(year, 12, 31) };
}

export function yearOf(key: DateKey): number {
  return parseKey(key).year;
}
