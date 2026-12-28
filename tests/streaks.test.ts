import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { buildHistory, habitPerformance, monthlyAverages, weekReport, weeklyAverages } from '../shared/analytics.ts';
import { addDays, eachDay } from '../shared/dates.ts';
import { buildEntryIndex, summarizeDay } from '../shared/scoring.ts';
import { habitStats, overallStreak } from '../shared/streaks.ts';
import type { Entry } from '../shared/types.ts';
import { entry, habit, numeric, settings } from './helpers.ts';

const S = settings();

describe('habit streaks', () => {
  it('counts consecutive completed days and resets on a miss', () => {
    const h = habit({ start: '2027-01-01' });
    const today = '2027-01-08';
    // ✓ ✓ ✓ ✗ ✓ ✓ (untracked 7th = missed) ✓(today)
    const values: Record<string, number> = { '01': 1, '02': 1, '03': 1, '04': 0, '05': 1, '06': 1, '08': 1 };
    const entries = Object.entries(values).map(([d, v]) => entry(h, `2027-01-${d}`, v));
    const stats = habitStats(h, buildEntryIndex(entries), today, S);
    assert.equal(stats.current, 1);
    assert.equal(stats.longest, 3);
    assert.equal(stats.successDays, 6);
    assert.equal(stats.missedDays, 2);
    assert.equal(stats.elapsedDays, 8);
    assert.equal(Math.round(stats.completionRate!), 75);
  });

  it('today being untracked does not break the streak', () => {
    const h = habit({ start: '2027-01-01' });
    const entries = ['2027-01-01', '2027-01-02', '2027-01-03'].map((d) => entry(h, d, 1));
    const stats = habitStats(h, buildEntryIndex(entries), '2027-01-04', S);
    assert.equal(stats.current, 3);
    assert.equal(stats.elapsedDays, 3, 'pending today is not an elapsed day');
  });

  it('a past untracked day breaks the streak', () => {
    const h = habit({ start: '2027-01-01' });
    const entries = ['2027-01-01', '2027-01-02', '2027-01-04'].map((d) => entry(h, d, 1));
    assert.equal(habitStats(h, buildEntryIndex(entries), '2027-01-05', S).current, 1);
  });

  it('today explicitly missed resets the streak', () => {
    const h = habit({ start: '2027-01-01' });
    const entries = [entry(h, '2027-01-01', 1), entry(h, '2027-01-02', 1), entry(h, '2027-01-03', 0)];
    const stats = habitStats(h, buildEntryIndex(entries), '2027-01-03', S);
    assert.equal(stats.current, 0);
    assert.equal(stats.longest, 2);
  });

  it('partial numeric days do not count unless the threshold allows it', () => {
    const strict = numeric(10_000, { start: '2027-01-01' });
    const lenient = numeric(10_000, { start: '2027-01-01', threshold: 80 });
    const days = ['2027-01-01', '2027-01-02', '2027-01-03'];
    const values = [10_000, 8_500, 12_000];
    const idx = buildEntryIndex([
      ...days.map((d, i) => entry(strict, d, values[i])),
      ...days.map((d, i) => entry(lenient, d, values[i])),
    ]);
    const s1 = habitStats(strict, idx, '2027-01-03', S);
    assert.equal(s1.current, 1);
    assert.equal(s1.longest, 1);
    assert.equal(s1.partialDays, 1);
    const s2 = habitStats(lenient, idx, '2027-01-03', S);
    assert.equal(s2.current, 3);
    assert.equal(s2.partialDays, 0);
  });

  it("Don't habits build a streak by being avoided", () => {
    const tea = habit({ category: 'dont', start: '2027-01-01' });
    const entries = [entry(tea, '2027-01-01', 1), entry(tea, '2027-01-02', 0), entry(tea, '2027-01-03', 1), entry(tea, '2027-01-04', 1)];
    const stats = habitStats(tea, buildEntryIndex(entries), '2027-01-04', S);
    assert.equal(stats.current, 2);
    assert.equal(stats.successDays, 3);
    assert.equal(stats.missedDays, 1);
  });

  it('editing a historical entry recalculates the streak', () => {
    const h = habit({ start: '2027-01-01' });
    const entries: Entry[] = eachDay('2027-01-01', '2027-01-10').map((d) => entry(h, d, d === '2027-01-05' ? 0 : 1));
    const before = habitStats(h, buildEntryIndex(entries), '2027-01-10', S);
    assert.equal(before.current, 5);
    assert.equal(before.longest, 5);

    const edited = entries.map((e) => (e.date === '2027-01-05' ? { ...e, value: 1 } : e));
    const after = habitStats(h, buildEntryIndex(edited), '2027-01-10', S);
    assert.equal(after.current, 10);
    assert.equal(after.longest, 10);

    const broken = edited.map((e) => (e.date === '2027-01-09' ? { ...e, value: 0 } : e));
    const again = habitStats(h, buildEntryIndex(broken), '2027-01-10', S);
    assert.equal(again.current, 1);
    assert.equal(again.longest, 8);
  });

  it('paused days neither add to nor reset the streak', () => {
    const h = habit({
      start: '2027-01-01',
      periods: [
        { start: '2027-01-01', end: '2027-01-03' },
        { start: '2027-01-10', end: null },
      ],
    });
    const entries = ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-10', '2027-01-11'].map((d) => entry(h, d, 1));
    const stats = habitStats(h, buildEntryIndex(entries), '2027-01-11', S);
    assert.equal(stats.current, 5);
    assert.equal(stats.elapsedDays, 5);
  });

  it('never looks at future days', () => {
    const h = habit({ start: '2027-02-01' });
    const stats = habitStats(h, buildEntryIndex([]), '2027-01-20', S);
    assert.deepEqual([stats.current, stats.elapsedDays, stats.completionRate], [0, 0, null]);
  });
});

describe('overall streak', () => {
  const day = (score: number | null, final = true) => ({ score, final }) as Parameters<typeof overallStreak>[0][number];

  it('counts consecutive days at or above the threshold', () => {
    const r = overallStreak([day(80), day(75), day(60), day(90), day(100), day(76)], 75);
    assert.deepEqual(r, { current: 3, longest: 3 });
  });

  it('today below the threshold does not break the streak; at/above it extends it', () => {
    assert.deepEqual(overallStreak([day(80), day(90), day(20, false)], 75), { current: 2, longest: 2 });
    assert.deepEqual(overallStreak([day(80), day(90), day(95, false)], 75), { current: 3, longest: 3 });
    assert.deepEqual(overallStreak([day(80), day(90), day(null, false)], 75), { current: 2, longest: 2 });
  });

  it('respects a custom threshold', () => {
    assert.deepEqual(overallStreak([day(60), day(65), day(70)], 60), { current: 3, longest: 3 });
  });

  it('works end-to-end from real summaries', () => {
    const a = habit({ start: '2027-01-01', weight: 3 });
    const b = numeric(100, { start: '2027-01-01', weight: 1 });
    const today = '2027-01-05';
    const entries = [
      entry(a, '2027-01-01', 1), entry(b, '2027-01-01', 100), // 100
      entry(a, '2027-01-02', 1), entry(b, '2027-01-02', 0), //   75
      entry(a, '2027-01-03', 0), entry(b, '2027-01-03', 100), // 25
      entry(a, '2027-01-04', 1), entry(b, '2027-01-04', 50), //  87.5
      entry(a, today, 1), //                                      today: 100 (b pending)
    ];
    const idx = buildEntryIndex(entries);
    const summaries = eachDay('2027-01-01', today).map((d) => summarizeDay([a, b], idx, d, today, S));
    assert.deepEqual(summaries.map((s) => s.score), [100, 75, 25, 87.5, 100]);
    assert.deepEqual(overallStreak(summaries, 75), { current: 2, longest: 2 });
  });
});

describe('analytics', () => {
  const a = habit({ start: '2027-01-04', name: 'Read' });
  const b = habit({ start: '2027-01-04', name: 'Walk' });
  const today = '2027-01-13'; // Wednesday
  const entries: Entry[] = [];
  for (const d of eachDay('2027-01-04', today)) {
    entries.push(entry(a, d, 1));
    if (d !== today) entries.push(entry(b, d, d < '2027-01-08' ? 1 : 0));
  }
  const idx = buildEntryIndex(entries);
  const history = buildHistory([a, b], idx, today, S);

  it('builds a history from the first tracked day to today', () => {
    assert.equal(history.size, 10);
    assert.equal(history.get('2027-01-04')!.score, 100);
    assert.equal(history.get('2027-01-09')!.score, 50);
    assert.equal(history.get(today)!.score, 100);
  });

  it('weekly report: Monday-start week, average, best day, successes', () => {
    const week = weekReport(history, today, today, S);
    assert.equal(week.from, '2027-01-11');
    assert.equal(week.to, '2027-01-17');
    assert.deepEqual(week.days.map((d) => d.score), [50, 50, 100, null, null, null, null]);
    assert.equal(week.days.filter((d) => d.future).length, 4);
    assert.equal(Math.round(week.average!), 67);
    assert.deepEqual(week.best, { date: today, score: 100 });
    assert.equal(week.successfulHabits, 3);

    const sundayWeek = weekReport(history, today, today, settings({ weekStart: 0 }));
    assert.equal(sundayWeek.from, '2027-01-10');
  });

  it('weekly and monthly averages', () => {
    const weeks = weeklyAverages(history, today, S, 3);
    assert.deepEqual(weeks.map((w) => w.from), ['2026-12-28', '2027-01-04', '2027-01-11']);
    assert.equal(weeks[0].average, null);
    assert.equal(Math.round(weeks[1].average!), 79); // (4×100 + 3×50) / 7 = 78.6
    const months = monthlyAverages(history, 2027);
    assert.equal(months.length, 12);
    assert.equal(months[0].average, (4 * 100 + 5 * 50 + 100) / 10);
    assert.equal(months[1].average, null);
  });

  it('ranks habits by completion rate', () => {
    const perf = habitPerformance([b, a], idx, today, S);
    assert.equal(perf[0].habit.name, 'Read');
    assert.equal(perf[0].stats.completionRate, 100);
    assert.equal(perf[1].habit.name, 'Walk');
    assert.equal(perf[1].stats.successDays, 4);
    assert.equal(perf[1].stats.elapsedDays, 9);
  });

  it('range-limited stats keep the full-history streak', () => {
    const range = { from: '2027-01-11', to: addDays(today, 0) };
    const s = habitStats(a, idx, today, S, range);
    assert.equal(s.current, 10);
    assert.equal(s.elapsedDays, 3);
  });
});
