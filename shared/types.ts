import type { DateKey } from './dates.ts';

export type Category = 'do' | 'dont';
export type TrackingType = 'boolean' | 'numeric';

/** A span of days (both ends inclusive) during which a habit was active. */
export interface ActivePeriod {
  start: DateKey;
  /** null while the habit is still active */
  end: DateKey | null;
}

export interface Habit {
  id: number;
  name: string;
  category: Category;
  description: string;
  trackingType: TrackingType;
  /** Daily target for numeric habits, null for boolean ones. */
  target: number | null;
  unit: string;
  /** Importance used by the daily score, 1–10. */
  weight: number;
  /**
   * Percent of the target (1–100) a numeric habit needs to count as a
   * successful (streak) day. 100 means the full target is required.
   */
  threshold: number;
  sortOrder: number;
  createdAt: string;
  active: boolean;
  periods: ActivePeriod[];
}

/**
 * One tracked day for one habit. Unique per (habitId, date).
 * value: boolean/Don't habits → 1 (done / avoided) or 0 (missed / slipped);
 *        numeric habits → the actual amount.
 */
export interface Entry {
  habitId: number;
  date: DateKey;
  value: number;
  updatedAt: string;
}

export type ThemePreference = 'system' | 'light' | 'dark';

export interface Settings {
  theme: ThemePreference;
  /** Minimum daily score that keeps the overall streak alive. */
  streakThreshold: number;
  /** Days before this date are ignored everywhere. null = no limit. */
  journeyStart: DateKey | null;
  /** 0 = Sunday, 1 = Monday */
  weekStart: 0 | 1;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  streakThreshold: 75,
  journeyStart: null,
  weekStart: 1,
};

export interface AppData {
  habits: Habit[];
  entries: Entry[];
  settings: Settings;
}

/** Status of one habit on one day. `pending` = today and not tracked yet. */
export type DayStatus = 'completed' | 'partial' | 'missed' | 'pending';
