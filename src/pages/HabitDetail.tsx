import { useMemo, useState } from 'react';
import { yearRange } from '../../shared/analytics.ts';
import { addMonths, endOfMonth, parseKey, startOfMonth, type DateKey } from '../../shared/dates.ts';
import { completionPct, entryKey, habitDayState, isApplicable, statusFromValue } from '../../shared/scoring.ts';
import { habitStats } from '../../shared/streaks.ts';
import type { Habit } from '../../shared/types.ts';
import { MonthCalendar, StatusMark, YearHeatmap, type CellInfo } from '../components/calendars.tsx';
import { Legend } from '../components/charts.tsx';
import { HabitControl } from '../components/HabitControl.tsx';
import { HabitForm } from '../components/HabitForm.tsx';
import { IconBan, IconChevronLeft, IconChevronRight, IconCircleCheck, IconEdit, IconPause, IconPlay } from '../components/Icons.tsx';
import { Badge, Button, Card, EmptyState, Modal, Stat } from '../components/ui.tsx';
import { fmtDay, fmtMonth, fmtNumber, fmtPct, fmtShortYear, habitTargetText, plural, STATUS_LABEL } from '../lib/format.ts';
import { href } from '../lib/router.ts';
import { useStore } from '../lib/store.tsx';

const TONE = { completed: 'good', partial: 'warning', missed: 'critical', pending: 'none' } as const;

export const HABIT_LEGEND = [
  { tone: 'good', label: 'Completed' },
  { tone: 'warning', label: 'Partial' },
  { tone: 'critical', label: 'Missed' },
  { tone: 'none', label: 'No activity' },
];

/** Status tone + tooltip for one habit on one day (shared with Analytics). */
export function habitCell(habit: Habit, date: DateKey, today: DateKey, store: ReturnType<typeof useStore>): CellInfo {
  const { index, data } = store;
  if (date > today) return { tone: 'future', kind: 'future', tooltip: <><strong>{fmtShortYear(date)}</strong><div>Upcoming</div></>, label: `${date}: upcoming` };
  if (!isApplicable(habit, date, data.settings)) {
    return { tone: 'off', kind: 'off', tooltip: <><strong>{fmtShortYear(date)}</strong><div>Not active</div></>, label: `${date}: not active` };
  }
  const entry = index.get(entryKey(habit.id, date));
  const state = habitDayState(habit, entry, date, today)!;
  const tone = entry ? TONE[state.status] : 'none';
  const detail = entry
    ? habit.trackingType === 'numeric'
      ? `${fmtNumber(entry.value)} / ${fmtNumber(habit.target ?? 0)} ${habit.unit} · ${Math.round(completionPct(habit, entry.value))}%`
      : STATUS_LABEL[statusFromValue(habit, entry.value)]
    : state.status === 'pending'
      ? 'Not tracked yet'
      : 'Not tracked (counts as missed)';
  return {
    tone,
    kind: entry ? (state.status as 'completed' | 'partial' | 'missed') : state.status === 'pending' ? 'pending' : 'untracked',
    pct: state.pct ?? 0,
    tooltip: (
      <>
        <strong>{fmtShortYear(date)}</strong>
        <div>{entry ? `${STATUS_LABEL[state.status]} · ${detail}` : detail}</div>
      </>
    ),
    label: `${date}: ${detail}`,
  };
}

export function HabitDetail({ id }: { id: number }) {
  const store = useStore();
  const { data, today, index } = store;
  const habit = data.habits.find((h) => h.id === id);
  const [month, setMonth] = useState(() => startOfMonth(today));
  const [year, setYear] = useState(() => parseKey(today).year);
  const [editingDay, setEditingDay] = useState<DateKey | null>(null);
  const [editing, setEditing] = useState(false);

  const stats = useMemo(() => (habit ? habitStats(habit, index, today, data.settings) : null), [habit, index, today, data.settings]);
  const yearStats = useMemo(() => {
    if (!habit) return null;
    const r = yearRange(year);
    return habitStats(habit, index, today, data.settings, r);
  }, [habit, index, today, data.settings, year]);
  const monthStats = useMemo(() => {
    if (!habit) return null;
    return habitStats(habit, index, today, data.settings, { from: month, to: endOfMonth(month) });
  }, [habit, index, today, data.settings, month]);

  if (!habit || !stats) {
    return (
      <div className="page">
        <Card>
          <EmptyState title="Habit not found" action={<a className="btn btn-secondary btn-md" href={href('/habits')}>Back to My Habits</a>}>
            It may have been deleted.
          </EmptyState>
        </Card>
      </div>
    );
  }

  const start = habit.periods.reduce((m, p) => (p.start < m ? p.start : m), habit.periods[0]?.start ?? today);
  const canEdit = (d: DateKey) => d <= today && isApplicable(habit, d, { ...data.settings, journeyStart: null });

  const toggleActive = async () => {
    try {
      await store.setHabitActive(habit.id, !habit.active);
      store.notify(habit.active ? 'Habit paused. History kept.' : 'Habit resumed');
    } catch (err) {
      store.notify((err as Error).message, 'error');
    }
  };

  return (
    <div className="page">
      <a className="link small back-link" href={href('/habits')}><IconChevronLeft size={14} /> My Habits</a>
      <header className="page-header">
        <div className="detail-title">
          <h1>{habit.name}</h1>
          {habit.description && <p className="muted">{habit.description}</p>}
          <div className="habit-meta">
            <Badge tone={habit.category} icon={habit.category === 'dont' ? <IconBan size={12} /> : <IconCircleCheck size={12} />}>
              {habit.category === 'dont' ? 'Don’t' : 'Do'}
            </Badge>
            {!habit.active && <Badge>Paused</Badge>}
            <span>{habitTargetText(habit)}</span>
            <span>Weight {habit.weight}</span>
            <span>Since {fmtShortYear(start)}</span>
          </div>
        </div>
        <div className="header-actions">
          <Button icon={habit.active ? <IconPause /> : <IconPlay />} onClick={toggleActive}>{habit.active ? 'Pause' : 'Resume'}</Button>
          <Button variant="primary" icon={<IconEdit />} onClick={() => setEditing(true)}>Edit</Button>
        </div>
      </header>

      <div className="stat-row">
        <Card><Stat label="Current streak" value={plural(stats.current, 'day')} /></Card>
        <Card><Stat label="Longest streak" value={plural(stats.longest, 'day')} /></Card>
        <Card><Stat label="Successful days" value={stats.successDays} hint={`of ${plural(stats.elapsedDays, 'tracked day')}`} /></Card>
        <Card><Stat label="Completion" value={fmtPct(stats.completionRate)} hint={`${stats.partialDays} partial · ${stats.missedDays} missed`} /></Card>
      </div>

      <div className="grid-two">
        <Card
          title={fmtMonth(month)}
          action={
            <div className="inline-nav">
              {month !== startOfMonth(today) && <Button size="sm" onClick={() => setMonth(startOfMonth(today))}>Today</Button>}
              <Button size="sm" variant="ghost" icon={<IconChevronLeft />} onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month" />
              <Button size="sm" variant="ghost" icon={<IconChevronRight />} onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month" />
            </div>
          }
        >
          <MonthCalendar
            month={month}
            weekStart={data.settings.weekStart}
            today={today}
            selected={editingDay}
            onSelect={setEditingDay}
            disabled={(d) => !canEdit(d)}
            day={(d) => {
              const c = habitCell(habit, d, today, store);
              return { mark: <StatusMark kind={c.kind ?? 'off'} pct={c.pct} />, tooltip: c.tooltip, label: c.label };
            }}
          />
          <div className="card-foot">
            <div className="mark-legend">
              <span><StatusMark kind="completed" size={16} /> Completed</span>
              <span><StatusMark kind="partial" pct={60} size={16} /> Partial</span>
              <span><StatusMark kind="missed" size={16} /> Missed</span>
              <span><StatusMark kind="untracked" size={16} /> Not tracked</span>
            </div>
            <span className="muted small">
              {monthStats?.elapsedDays ? `${monthStats.successDays}/${monthStats.elapsedDays} days · ${fmtPct(monthStats.completionRate)}` : 'No days yet'}
            </span>
          </div>
          <p className="muted small">Click any past day to edit it. Streaks recalculate instantly.</p>
        </Card>

        <Card
          title={`Activity in ${year}`}
          action={
            <div className="inline-nav">
              <Button size="sm" variant="ghost" icon={<IconChevronLeft />} onClick={() => setYear(year - 1)} aria-label="Previous year" />
              <span className="small">{year}</span>
              <Button size="sm" variant="ghost" icon={<IconChevronRight />} onClick={() => setYear(year + 1)} disabled={year > parseKey(today).year} aria-label="Next year" />
            </div>
          }
        >
          <YearHeatmap
            year={year}
            weekStart={data.settings.weekStart}
            today={today}
            cell={(d) => habitCell(habit, d, today, store)}
            onSelect={(d) => canEdit(d) && setEditingDay(d)}
          />
          <div className="card-foot">
            <Legend items={HABIT_LEGEND} />
            <span className="muted small">
              {yearStats?.elapsedDays ? `${yearStats.successDays} successful days · ${fmtPct(yearStats.completionRate)}` : 'No tracked days this year'}
            </span>
          </div>
        </Card>
      </div>

      {editingDay && (
        <Modal title={fmtDay(editingDay)} onClose={() => setEditingDay(null)} width={460}>
          <p className="muted small">{habit.name}</p>
          <HabitControl habit={habit} date={editingDay} entry={index.get(entryKey(habit.id, editingDay))} />
          <p className="muted small" style={{ marginTop: 16 }}>
            {habitCell(habit, editingDay, today, store).label.split(': ')[1]}
          </p>
        </Modal>
      )}
      {editing && <HabitForm habit={habit} onClose={() => setEditing(false)} />}
    </div>
  );
}
