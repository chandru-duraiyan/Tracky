/**
 * Fills a separate demo database with sample habits and ~3 months of history
 * so the dashboard and analytics have something to show.
 *
 *   npm run demo        (seeds data/demo.db, then starts the app on it)
 *
 * Never touches the real database (data/tracky.db).
 */
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.ts';
import * as repo from '../server/repo.ts';
import { addDays, eachDay, todayKey } from '../shared/dates.ts';
import type { HabitInput } from '../shared/validation.ts';

const file = process.env.TRACKY_DB ?? fileURLToPath(new URL('../data/demo.db', import.meta.url));
if (file.endsWith('tracky.db')) throw new Error('Refusing to seed the real database.');
for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true });

const db = openDb(file);
const today = todayKey();
const start = addDays(today, -88);

// Deterministic PRNG so the demo looks the same every run.
let seed = 20270101;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);

const base = { description: '', unit: '', target: null, threshold: 100, startDate: start } as const;
const defs: (HabitInput & { p: number })[] = [
  { ...base, name: 'Walk 10,000 steps', category: 'do', trackingType: 'numeric', target: 10000, unit: 'steps', weight: 2, threshold: 80, p: 0.7, description: 'Move every day.' },
  { ...base, name: 'Learn something new', category: 'do', trackingType: 'boolean', weight: 3, p: 0.8 },
  { ...base, name: 'Read for 30 minutes', category: 'do', trackingType: 'numeric', target: 30, unit: 'minutes', weight: 2, p: 0.6 },
  { ...base, name: 'Practice English speaking', category: 'do', trackingType: 'boolean', weight: 2, p: 0.55, startDate: addDays(today, -40) },
  { ...base, name: 'Quit tea', category: 'dont', trackingType: 'boolean', weight: 2, p: 0.75 },
  { ...base, name: 'No social media scrolling', category: 'dont', trackingType: 'boolean', weight: 1, p: 0.5 },
];

for (const def of defs) {
  const { p, ...input } = def;
  const habit = repo.createHabit(db, input);
  for (const day of eachDay(input.startDate, addDays(today, -1))) {
    // Gradual improvement over time, plus the odd untracked day.
    const progress = (eachDay(start, day).length / 88) * 0.2;
    if (rand() < 0.04) continue;
    const hit = rand() < p + progress;
    let value: number;
    if (input.trackingType === 'numeric') {
      const t = input.target!;
      value = hit ? Math.round(t * (0.85 + rand() * 0.4)) : Math.round(t * rand() * 0.75);
    } else {
      value = hit ? 1 : 0;
    }
    repo.upsertEntry(db, habit.id, day, value);
  }
  // Today: only part of the list is tracked so far.
  if (habit.id === 2) repo.upsertEntry(db, habit.id, today, 1);
  if (habit.id === 1) repo.upsertEntry(db, habit.id, today, 6400);
  if (habit.id === 5) repo.upsertEntry(db, habit.id, today, 1);
}

console.log(`Seeded ${defs.length} habits from ${start} to ${today} in ${file}`);
db.close();
