import { useEffect, useState, type KeyboardEvent } from 'react';
import type { DateKey } from '../../shared/dates.ts';
import { completionPct, statusFromValue } from '../../shared/scoring.ts';
import type { Entry, Habit } from '../../shared/types.ts';
import { fmtNumber } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { IconBan, IconCheck, IconTarget, IconUndo, IconX } from './Icons.tsx';
import { ProgressBar } from './ui.tsx';

const STATUS_TONE = { completed: 'good', partial: 'warning', missed: 'critical' } as const;

/** Quick tracking control for one habit on one day. */
export function HabitControl({ habit, date, entry }: { habit: Habit; date: DateKey; entry: Entry | undefined }) {
  if (habit.trackingType === 'numeric') return <NumericControl habit={habit} date={date} entry={entry} />;
  return <BooleanControl habit={habit} date={date} entry={entry} />;
}

function BooleanControl({ habit, date, entry }: { habit: Habit; date: DateKey; entry: Entry | undefined }) {
  const { setEntry, clearEntry } = useStore();
  const dont = habit.category === 'dont';
  const value = entry?.value;
  const toggle = (v: 0 | 1) => (value === v ? clearEntry(habit.id, date) : setEntry(habit.id, date, v));
  return (
    <div className="track-buttons" role="group" aria-label={`Track ${habit.name}`}>
      <button
        type="button"
        className={`track-btn yes ${value === 1 ? 'on' : ''}`}
        aria-pressed={value === 1}
        aria-label={dont ? 'Avoided' : 'Done'}
        onClick={() => toggle(1)}
        title={value === 1 ? 'Tap again to clear' : dont ? 'Avoided' : 'Done'}
      >
        {dont ? <IconBan size={17} /> : <IconCheck size={17} />}
        <span className="track-label">{dont ? 'Avoided' : 'Done'}</span>
      </button>
      <button
        type="button"
        className={`track-btn no ${value === 0 ? 'on' : ''}`}
        aria-pressed={value === 0}
        aria-label={dont ? 'Slipped' : 'Missed'}
        onClick={() => toggle(0)}
        title={value === 0 ? 'Tap again to clear' : dont ? 'Slipped' : 'Missed'}
      >
        <IconX size={17} />
        <span className="track-label">{dont ? 'Slipped' : 'Missed'}</span>
      </button>
    </div>
  );
}

function NumericControl({ habit, date, entry }: { habit: Habit; date: DateKey; entry: Entry | undefined }) {
  const { setEntry, clearEntry } = useStore();
  const [draft, setDraft] = useState(entry ? String(entry.value) : '');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(entry ? String(entry.value) : '');
    setError(null);
  }, [entry?.value, date, entry]);

  const commit = () => {
    const raw = draft.trim();
    if (raw === '') {
      if (entry) void clearEntry(habit.id, date);
      setError(null);
      return;
    }
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0) {
      setError('Enter 0 or more');
      return;
    }
    setError(null);
    if (v !== entry?.value) void setEntry(habit.id, date, v);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur();
    if (e.key === 'Escape') {
      setDraft(entry ? String(entry.value) : '');
      e.currentTarget.blur();
    }
  };

  const pct = entry ? completionPct(habit, entry.value) : 0;
  const status = entry ? statusFromValue(habit, entry.value) : null;

  return (
    <div className="numeric-control">
      <div className="numeric-row">
        <div className={`numeric-input ${error ? 'invalid' : ''}`}>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={draft}
            placeholder="0"
            aria-label={`${habit.name} actual (${habit.unit || 'value'})`}
            aria-invalid={!!error}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={onKey}
          />
          <span className="numeric-target">
            <span className="numeric-of">/ {fmtNumber(habit.target ?? 0)}</span> {habit.unit}
          </span>
        </div>
        <button
          type="button"
          className={`track-btn yes icon-only ${status === 'completed' && entry!.value >= (habit.target ?? Infinity) ? 'on' : ''}`}
          onClick={() => setEntry(habit.id, date, habit.target ?? 0)}
          title="Hit the target"
          aria-label="Mark target reached" aria-pressed={!!entry && entry.value >= (habit.target ?? Infinity)}
        >
          <IconTarget size={16} />
        </button>
        <button
          type="button"
          className={`track-btn no icon-only ${entry?.value === 0 ? 'on' : ''}`}
          onClick={() => (entry?.value === 0 ? clearEntry(habit.id, date) : setEntry(habit.id, date, 0))}
          title="Missed (0)"
          aria-label="Mark missed"
          aria-pressed={entry?.value === 0}
        >
          <IconX size={16} />
        </button>
        {entry && entry.value !== 0 ? (
          <button type="button" className="track-btn ghost icon-only" onClick={() => clearEntry(habit.id, date)} title="Clear" aria-label="Clear entry">
            <IconUndo size={15} />
          </button>
        ) : (
          <span className="track-slot" aria-hidden="true" />
        )}
      </div>
      <div className="numeric-progress">
        <ProgressBar value={pct} tone={status ? STATUS_TONE[status] : 'none'} />
        <span className="numeric-pct">{entry ? `${Math.round(pct)}%` : error ?? '—'}</span>
      </div>
    </div>
  );
}
