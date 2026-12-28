import type { DateKey } from '../shared/dates.ts';
import { DEFAULT_SETTINGS, type Entry, type Habit, type Settings } from '../shared/types.ts';

let nextId = 1;

export function habit(over: Partial<Habit> & { start?: DateKey } = {}): Habit {
  const { start = '2027-01-01', ...rest } = over;
  return {
    id: nextId++,
    name: 'Habit',
    category: 'do',
    description: '',
    trackingType: 'boolean',
    target: null,
    unit: '',
    weight: 1,
    threshold: 100,
    sortOrder: 0,
    createdAt: `${start}T08:00:00.000Z`,
    active: true,
    periods: [{ start, end: null }],
    ...rest,
  };
}

export function numeric(target: number, over: Partial<Habit> & { start?: DateKey } = {}): Habit {
  return habit({ trackingType: 'numeric', target, unit: 'units', ...over });
}

export function entry(h: Habit, date: DateKey, value: number): Entry {
  return { habitId: h.id, date, value, updatedAt: `${date}T20:00:00.000Z` };
}

export const settings = (over: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, ...over });
