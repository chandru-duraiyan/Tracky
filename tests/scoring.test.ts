import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import {
  buildEntryIndex,
  completionPct,
  roundScore,
  scoreCategory,
  statusFromValue,
  summarizeDay,
  weightedScore,
} from '../shared/scoring.ts';
import { entry, habit, numeric, settings } from './helpers.ts';

const TODAY = '2027-03-10';
const S = settings();

describe('completion percentage', () => {
  it('boolean Do habit: completed = 100, not completed = 0', () => {
    const h = habit();
    assert.equal(completionPct(h, 1), 100);
    assert.equal(completionPct(h, 0), 0);
  });

  it('numeric Do habit: actual / target, capped at 100', () => {
    const steps = numeric(10_000);
    assert.equal(completionPct(steps, 8_500), 85);
    assert.equal(completionPct(steps, 10_000), 100);
    assert.equal(completionPct(steps, 14_000), 100);
    assert.equal(completionPct(steps, 0), 0);
    assert.equal(completionPct(steps, -5), 0);
  });

  it("Don't habit: avoided = 100, occurred = 0", () => {
    const tea = habit({ category: 'dont' });
    assert.equal(completionPct(tea, 1), 100);
    assert.equal(completionPct(tea, 0), 0);
    assert.equal(statusFromValue(tea, 1), 'completed');
    assert.equal(statusFromValue(tea, 0), 'missed');
  });
});

describe('status', () => {
  it('numeric: target met or exceeded is completed, below is partial, 0 is missed', () => {
    const steps = numeric(10_000);
    assert.equal(statusFromValue(steps, 12_000), 'completed');
    assert.equal(statusFromValue(steps, 10_000), 'completed');
    assert.equal(statusFromValue(steps, 8_500), 'partial');
    assert.equal(statusFromValue(steps, 0), 'missed');
  });

  it('numeric with a custom threshold counts reaching it as completed', () => {
    const steps = numeric(10_000, { threshold: 80 });
    assert.equal(statusFromValue(steps, 8_500), 'completed');
    assert.equal(statusFromValue(steps, 8_000), 'completed');
    assert.equal(statusFromValue(steps, 7_999), 'partial');
  });
});

describe('daily score', () => {
  it('weighted average of the spec example', () => {
    const steps = numeric(10_000, { weight: 2 });
    const learn = habit({ weight: 3 });
    const tea = habit({ category: 'dont', weight: 2 });
    const leetcode = habit({ weight: 2 });
    const index = buildEntryIndex([
      entry(steps, '2027-03-09', 8_000),
      entry(learn, '2027-03-09', 1),
      entry(tea, '2027-03-09', 1),
      entry(leetcode, '2027-03-09', 0),
    ]);
    const day = summarizeDay([steps, learn, tea, leetcode], index, '2027-03-09', TODAY, S);
    // (80×2 + 100×3 + 100×2 + 0×2) / 9 = 660 / 9 = 73.33…
    assert.equal(roundScore(day.score!), 73.3);
    assert.equal(day.completed, 2);
    assert.equal(day.partial, 1);
    assert.equal(day.missed, 1);
    assert.equal(scoreCategory(day.score!).label, 'Average');
  });

  it('always stays within 0–100 and is null with nothing scored', () => {
    assert.equal(weightedScore([]), null);
    assert.equal(weightedScore([{ pct: null, weight: 3 }]), null);
    assert.equal(weightedScore([{ pct: 100, weight: 1 }, { pct: 100, weight: 9 }]), 100);
    assert.equal(weightedScore([{ pct: 0, weight: 4 }]), 0);
  });

  it('score categories', () => {
    assert.equal(scoreCategory(100).label, 'Excellent');
    assert.equal(scoreCategory(90).label, 'Excellent');
    assert.equal(scoreCategory(89.9).label, 'Great');
    assert.equal(scoreCategory(75).label, 'Great');
    assert.equal(scoreCategory(74.9).label, 'Average');
    assert.equal(scoreCategory(50).label, 'Average');
    assert.equal(scoreCategory(49).label, 'Needs Improvement');
    assert.equal(scoreCategory(25).label, 'Needs Improvement');
    assert.equal(scoreCategory(24.9).label, 'Poor');
    assert.equal(scoreCategory(0).label, 'Poor');
  });

  it('today: untracked habits are pending, not missed, and leave the score alone', () => {
    const a = habit({ weight: 2 });
    const b = habit({ weight: 1 });
    const c = habit({ weight: 1 });

    const empty = summarizeDay([a, b, c], buildEntryIndex([]), TODAY, TODAY, S);
    assert.equal(empty.score, null, 'an untouched day is not scored as zero');
    assert.equal(empty.pending, 3);
    assert.equal(empty.missed, 0);
    assert.equal(empty.final, false);

    const partial = summarizeDay([a, b, c], buildEntryIndex([entry(a, TODAY, 1), entry(b, TODAY, 0)]), TODAY, TODAY, S);
    // only tracked habits: (100×2 + 0×1) / 3
    assert.equal(roundScore(partial.score!), 66.7);
    assert.equal(partial.pending, 1);
    assert.equal(partial.missed, 1);
  });

  it('past days: untracked habits count as missed (0%)', () => {
    const a = habit({ weight: 1 });
    const b = habit({ weight: 1 });
    const day = summarizeDay([a, b], buildEntryIndex([entry(a, '2027-03-01', 1)]), '2027-03-01', TODAY, S);
    assert.equal(day.score, 50);
    assert.equal(day.missed, 1);
    assert.equal(day.states.find((s) => s.habit === b)!.untracked, true);
  });

  it('future days are never scored or marked missed', () => {
    const a = habit();
    const day = summarizeDay([a], buildEntryIndex([]), '2027-03-11', TODAY, S);
    assert.equal(day.score, null);
    assert.equal(day.applicable, 0);
    assert.equal(day.missed, 0);
  });

  it('a new habit only affects days from its start date', () => {
    const old = habit({ start: '2027-01-01' });
    const fresh = habit({ start: '2027-03-05' });
    const index = buildEntryIndex([entry(old, '2027-03-04', 1), entry(old, '2027-03-06', 1)]);
    assert.equal(summarizeDay([old, fresh], index, '2027-03-04', TODAY, S).score, 100);
    assert.equal(summarizeDay([old, fresh], index, '2027-03-06', TODAY, S).score, 50);
  });

  it('a deactivated habit keeps counting for its active days only', () => {
    const paused = habit({ start: '2027-01-01', active: false, periods: [{ start: '2027-01-01', end: '2027-03-03' }] });
    const other = habit();
    const index = buildEntryIndex([entry(paused, '2027-03-02', 1), entry(other, '2027-03-02', 0), entry(other, '2027-03-05', 1)]);
    assert.equal(summarizeDay([paused, other], index, '2027-03-02', TODAY, S).score, 50, 'history preserved');
    assert.equal(summarizeDay([paused, other], index, '2027-03-05', TODAY, S).score, 100, 'ignored after deactivation');
  });

  it('the journey start date hides earlier days', () => {
    const a = habit({ start: '2027-01-01' });
    const s = settings({ journeyStart: '2027-02-01' });
    assert.equal(summarizeDay([a], buildEntryIndex([]), '2027-01-15', TODAY, s).applicable, 0);
    assert.equal(summarizeDay([a], buildEntryIndex([]), '2027-02-01', TODAY, s).applicable, 1);
  });
});
