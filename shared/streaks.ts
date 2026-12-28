/**
 * Streak rules.
 *
 * Per habit:
 *  - a successful day (completed, or numeric at/above its threshold) adds one
 *  - a missed or below-threshold day resets the current streak
 *  - a past day that was never tracked counts as missed
 *  - today only breaks the streak if it is explicitly tracked as a failure
 *  - days on which the habit was paused (inactive) neither add nor reset
 *  - future days are never considered
 *
 * Overall: consecutive days whose daily score is at least the threshold.
 * Today counts once it reaches the threshold but never breaks the streak.
 */
import { addDays, type DateKey } from './dates.ts';
import { entryKey, firstApplicableDate, habitDayState, isApplicable, type DaySummary, type EntryIndex } from './scoring.ts';
import type { Habit, Settings } from './types.ts';

export interface HabitStats {
  current: number;
  longest: number;
  /** Days counted as successful (green) */
  successDays: number;
  partialDays: number;
  missedDays: number;
  /** Applicable days so far, excluding a pending today */
  elapsedDays: number;
  /** successDays / elapsedDays × 100, null if no elapsed days */
  completionRate: number | null;
}

export interface DateRange {
  from: DateKey;
  to: DateKey;
}

/**
 * Streaks over the habit's whole history; counts (success / partial / missed
 * / completion rate) limited to `range` when given.
 */
export function habitStats(
  habit: Habit,
  index: EntryIndex,
  today: DateKey,
  settings: Settings,
  range?: DateRange,
): HabitStats {
  const stats: HabitStats = { current: 0, longest: 0, successDays: 0, partialDays: 0, missedDays: 0, elapsedDays: 0, completionRate: null };
  const first = firstApplicableDate(habit, settings);
  if (!first || first > today) return stats;

  let run = 0;
  for (let d = first; d <= today; d = addDays(d, 1)) {
    if (!isApplicable(habit, d, settings)) continue;
    const state = habitDayState(habit, index.get(entryKey(habit.id, d)), d, today);
    if (!state || state.status === 'pending') continue;

    if (state.success) {
      run += 1;
      if (run > stats.longest) stats.longest = run;
    } else {
      run = 0;
    }

    if (range && (d < range.from || d > range.to)) continue;
    stats.elapsedDays += 1;
    if (state.success) stats.successDays += 1;
    else if (state.status === 'partial') stats.partialDays += 1;
    else stats.missedDays += 1;
  }
  stats.current = run;
  stats.completionRate = stats.elapsedDays ? (stats.successDays / stats.elapsedDays) * 100 : null;
  return stats;
}

export interface OverallStreak {
  current: number;
  longest: number;
}

/** `summaries` must be in chronological order and end at (or before) today. */
export function overallStreak(summaries: readonly DaySummary[], threshold: number): OverallStreak {
  let run = 0;
  let longest = 0;
  for (const day of summaries) {
    if (day.score === null) continue; // nothing to score that day: skip
    if (day.score >= threshold - 1e-9) {
      run += 1;
      if (run > longest) longest = run;
    } else if (day.final) {
      run = 0;
    }
    // A non-final (today) day below the threshold is still in progress.
  }
  return { current: run, longest };
}
