import { formatKey, parseKey, type DateKey } from '../../shared/dates.ts';
import { roundScore, scoreCategory, type ScoreCategoryKey } from '../../shared/scoring.ts';
import type { DayStatus, Habit } from '../../shared/types.ts';

const nf = new Intl.NumberFormat();

export const fmtNumber = (n: number) => nf.format(Math.round(n * 100) / 100);

export const fmtScore = (s: number | null | undefined) => (s == null ? '\u2014' : String(roundScore(s)));

export const fmtPct = (p: number | null | undefined) => (p == null ? '\u2014' : `${Math.round(p)}%`);

export const fmtDay = (d: DateKey) => formatKey(d, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
export const fmtShort = (d: DateKey) => formatKey(d, { month: 'short', day: 'numeric' });
export const fmtShortYear = (d: DateKey) => formatKey(d, { month: 'short', day: 'numeric', year: 'numeric' });
export const fmtWeekday = (d: DateKey) => formatKey(d, { weekday: 'short' });
export const fmtMonth = (d: DateKey) => formatKey(d, { month: 'long', year: 'numeric' });
export const fmtMonthShort = (d: DateKey) => formatKey(d, { month: 'short' });

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** Status palette step for a score (paired with its label in the UI). */
export const CATEGORY_TONE: Record<ScoreCategoryKey, string> = {
  excellent: 'good',
  great: 'good',
  average: 'warning',
  'needs-improvement': 'serious',
  poor: 'critical',
};

export function scoreTone(score: number | null): string {
  return score == null ? 'none' : CATEGORY_TONE[scoreCategory(score).key];
}

/** Heatmap level 0–5 for a daily score (0 = nothing scored). */
export function scoreLevel(score: number | null | undefined): number {
  if (score == null) return 0;
  const s = roundScore(score);
  if (s >= 90) return 5;
  if (s >= 75) return 4;
  if (s >= 50) return 3;
  if (s >= 25) return 2;
  return 1;
}

export const STATUS_LABEL: Record<DayStatus | 'none', string> = {
  completed: 'Completed',
  partial: 'Partial',
  missed: 'Missed',
  pending: 'Not tracked yet',
  none: 'No activity',
};

export function successWord(habit: Habit, success: boolean) {
  if (habit.category === 'dont') return success ? 'Avoided' : 'Slipped';
  return success ? 'Done' : 'Missed';
}

export function habitTargetText(habit: Habit): string {
  if (habit.category === 'dont') return 'Avoid daily';
  if (habit.trackingType === 'numeric' && habit.target) {
    const t = `${fmtNumber(habit.target)} ${habit.unit}`.trim();
    return habit.threshold < 100 ? `${t} \u00b7 counts at ${habit.threshold}%` : t;
  }
  return 'Daily check-in';
}

// ------------------------------------------------------------- motivation

const MESSAGES = {
  empty: ['Every journey starts with a single step.', 'Add the first habit you want to build.'],
  start: ['One good day at a time.', 'Small steps. Daily progress.', 'Show up today. That\u2019s the whole trick.'],
  high: ['Consistency beats perfection.', 'This is what a good day looks like.', 'Quietly excellent. Keep it up.'],
  good: ['Don\u2019t break the chain.', 'Solid day. Keep the rhythm.', 'You are building something that lasts.'],
  mid: ['You are making progress. Keep going.', 'Halfway there beats not started.', 'A little more and today is a great day.'],
  low: ['Small steps still count.', 'Pick one habit and win it.', 'Tomorrow is a fresh square on the calendar.'],
};

/** A short message chosen deterministically from the day and how it is going. */
export function motivation(date: DateKey, score: number | null, habitCount: number, overallStreak: number): string {
  if (habitCount === 0) return MESSAGES.empty[0];
  const { day } = parseKey(date);
  let pool: string[];
  if (score == null) pool = MESSAGES.start;
  else if (score >= 90) pool = MESSAGES.high;
  else if (score >= 75) pool = MESSAGES.good;
  else if (score >= 50) pool = MESSAGES.mid;
  else pool = MESSAGES.low;
  const msg = pool[day % pool.length];
  if (overallStreak >= 3 && score != null && score >= 75) return `${overallStreak} strong days in a row. ${msg}`;
  return msg;
}
