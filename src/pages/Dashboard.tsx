import { useEffect, useMemo, useState } from 'react';
import { weekReport } from '../../shared/analytics.ts';
import { addDays, isValidKey, parseKey, type DateKey } from '../../shared/dates.ts';
import { entryKey, scoreCategory, summarizeDay, type DaySummary, type HabitDayState } from '../../shared/scoring.ts';
import { habitStats, overallStreak, type HabitStats } from '../../shared/streaks.ts';
import type { Entry } from '../../shared/types.ts';
import { StatusMark } from '../components/calendars.tsx';
import { BarChart, MiniRing, ScoreRing } from '../components/charts.tsx';
import { DatePicker } from '../components/DatePicker.tsx';
import { HabitControl } from '../components/HabitControl.tsx';
import { HabitForm } from '../components/HabitForm.tsx';
import { IconChevronLeft, IconChevronRight, IconCircleCheck, IconFlame, IconPlus } from '../components/Icons.tsx';
import { Button, Card, EmptyState, Stat } from '../components/ui.tsx';
import { fmtDay, fmtPct, fmtScore, fmtShort, fmtWeekday, habitTargetText, motivation, plural, scoreTone, STATUS_LABEL } from '../lib/format.ts';
import { href, navigate, useRoute } from '../lib/router.ts';
import { useStore } from '../lib/store.tsx';
import { useIsPhone } from '../lib/useMedia.ts';

export function Dashboard() {
  const { data, today, index, history } = useStore();
  const { query } = useRoute();
  const { habits, settings } = data;
  const [creating, setCreating] = useState(false);
  const phone = useIsPhone();

  const qDate = query.get('date');
  const date: DateKey = qDate && isValidKey(qDate) && qDate <= today ? qDate : today;
  const isToday = date === today;
  const setDate = (d: DateKey) => navigate(d === today ? '/' : `/?date=${d}`);

  const summary = useMemo(() => history.get(date) ?? summarizeDay(habits, index, date, today, settings), [history, date, habits, index, today, settings]);
  const overall = useMemo(() => overallStreak([...history.values()], settings.streakThreshold), [history, settings.streakThreshold]);
  const week = useMemo(() => weekReport(history, date, today, settings), [history, date, today, settings]);
  const streaks = useMemo(() => new Map(habits.map((h) => [h.id, habitStats(h, index, today, settings)])), [habits, index, today, settings]);

  // ← / → move between days (unless typing or a dialog is open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
      if (document.querySelector('.modal-backdrop, .datepicker-pop')) return;
      if (e.key === 'ArrowLeft') setDate(addDays(date, -1));
      if (e.key === 'ArrowRight' && date < today) setDate(addDays(date, 1));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const activeCount = habits.filter((h) => h.active).length;
  const category = summary.score == null ? null : scoreCategory(summary.score);
  const doStates = summary.states.filter((s) => s.habit.category === 'do');
  const dontStates = summary.states.filter((s) => s.habit.category === 'dont');

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">{isToday ? 'Today' : 'Looking back'}</p>
          <h1>{fmtDay(date)}</h1>
        </div>
        <div className="date-nav">
          <Button size="sm" variant="ghost" icon={<IconChevronLeft />} onClick={() => setDate(addDays(date, -1))} aria-label="Previous day" />
          {!isToday && <Button size="sm" onClick={() => setDate(today)}>Today</Button>}
          <DatePicker
            size="sm"
            align="right"
            ariaLabel="Choose a date"
            value={date}
            max={today}
            today={today}
            weekStart={settings.weekStart}
            onChange={(d) => d && setDate(d)}
            dayTone={(d) => {
              const sc = history.get(d)?.score;
              return sc == null ? null : scoreTone(sc);
            }}
            dayTitle={(d) => {
              const sc = history.get(d)?.score;
              return sc == null ? undefined : `Score ${fmtScore(sc)}`;
            }}
          />
          <Button size="sm" variant="ghost" icon={<IconChevronRight />} onClick={() => setDate(addDays(date, 1))} disabled={isToday} aria-label="Next day" />
        </div>
      </header>

      {habits.length === 0 ? (
        <Card>
          <EmptyState
            icon={<IconCircleCheck size={26} />}
            title="Welcome to Tracky"
            action={<Button variant="primary" icon={<IconPlus />} onClick={() => setCreating(true)}>Create your first habit</Button>}
          >
            Small steps. Daily progress. Better you. Add the habits you want to build, and the ones you want to break.
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="week-strip" role="group" aria-label="Days of this week">
            {week.days.map((d) => (
              <button
                key={d.date}
                type="button"
                className={`week-day ${d.date === date ? 'selected' : ''} ${d.date === today ? 'is-today' : ''}`}
                disabled={d.future}
                aria-pressed={d.date === date}
                aria-label={`${fmtDay(d.date)}${d.score != null ? `, score ${fmtScore(d.score)}` : ''}`}
                onClick={() => setDate(d.date)}
              >
                <span className="week-day-name">{fmtWeekday(d.date)}</span>
                <MiniRing score={d.future ? null : d.score} size={phone ? 32 : 38}>{parseKey(d.date).day}</MiniRing>
                <span className="week-day-score">{d.future ? '' : fmtScore(d.score)}</span>
              </button>
            ))}
          </div>

          <Card className="summary-card">
            <div className="summary">
              <ScoreRing score={summary.score} size={phone ? 116 : 152} caption={category ? undefined : 'Not started'} />
              <div className="summary-body">
                <div className="summary-head">
                  <h2 className="card-title">{isToday ? 'Today’s score' : 'Daily score'}</h2>
                  {category && <span className={`score-pill tone-pill-${scoreTone(summary.score)}`}>{category.label}</span>}
                </div>
                <p className="muted small">
                  {summary.applicable === 0
                    ? 'No habits were active on this day.'
                    : summary.pending > 0
                      ? `${summary.applicable - summary.pending} of ${summary.applicable} tracked · ${summary.pending} to go`
                      : isToday
                        ? 'Every habit is tracked for today.'
                        : 'Final score for this day.'}
                </p>
                {summary.applicable > 0 && <StatusBreakdown summary={summary} />}
              </div>
            </div>
            <div className="summary-foot">
              <div className="summary-streak" title={`Days in a row scoring ${settings.streakThreshold}+`}>
                <span className="summary-streak-icon"><IconFlame size={16} /></span>
                <div>
                  <div className="summary-streak-value">{plural(overall.current, 'day')}</div>
                  <div className="muted small">streak · best {overall.longest}</div>
                </div>
              </div>
              <p className="summary-quote">“{motivation(date, summary.score, activeCount, overall.current)}”</p>
            </div>
          </Card>

          <div className="grid-main">
            <Card
              title={isToday ? 'Today’s habits' : `Habits on ${fmtShort(date)}`}
              action={<Button size="sm" variant="ghost" icon={<IconPlus />} onClick={() => setCreating(true)}>New habit</Button>}
            >
              {summary.states.length === 0 ? (
                <EmptyState title="Nothing to track on this day">
                  {date < today ? 'None of your habits were active yet.' : 'All your habits are paused. Resume one from My Habits.'}
                </EmptyState>
              ) : (
                <div className="checklist">
                  {doStates.length > 0 && <ChecklistGroup title="Do" states={doStates} date={date} streaks={streaks} getEntry={(id) => index.get(entryKey(id, date))} />}
                  {dontStates.length > 0 && <ChecklistGroup title="Don’t" states={dontStates} date={date} streaks={streaks} getEntry={(id) => index.get(entryKey(id, date))} />}
                </div>
              )}
            </Card>

            <Card title="This week" action={<a className="link small" href={href('/analytics')}>Analytics →</a>}>
              <BarChart
                threshold={settings.streakThreshold}
                onSelect={(d) => d <= today && setDate(d)}
                bars={week.days.map((d) => ({
                  key: d.date,
                  label: fmtWeekday(d.date),
                  value: d.score,
                  active: d.date === date,
                  muted: !d.final,
                  showValue: d.date === date && d.score != null,
                  tooltip: (
                    <>
                      <strong>{fmtShort(d.date)}</strong>
                      <div>{d.future ? 'Upcoming' : d.score == null ? 'No score' : `Score ${fmtScore(d.score)}${d.final ? '' : ' (in progress)'}`}</div>
                    </>
                  ),
                }))}
              />
              <div className="stat-grid three week-stats">
                <Stat label="Weekly average" value={fmtScore(week.average)} />
                <Stat label="Best day" value={week.best ? fmtWeekday(week.best.date) : '—'} hint={week.best ? `Score ${fmtScore(week.best.score)}` : undefined} />
                <Stat label="Habits done" value={week.successfulHabits} hint="habit-days this week" />
              </div>
            </Card>
          </div>
        </>
      )}

      {creating && <HabitForm onClose={() => setCreating(false)} />}
    </div>
  );
}

function ChecklistGroup({
  title,
  states,
  date,
  streaks,
  getEntry,
}: {
  title: string;
  states: HabitDayState[];
  date: DateKey;
  streaks: Map<number, HabitStats>;
  getEntry: (habitId: number) => Entry | undefined;
}) {
  const done = states.filter((s) => s.status === 'completed').length;
  return (
    <section className="checklist-group" aria-label={`${title} habits`}>
      <div className="checklist-group-title">
        <span>{title}</span>
        <span className="checklist-count">{done}/{states.length}</span>
      </div>
      {states.map((s) => {
        const streak = streaks.get(s.habit.id);
        const entry = getEntry(s.habit.id);
        return (
          <div key={s.habit.id} className={`habit-row status-${s.status} type-${s.habit.trackingType}`}>
            <span className="habit-row-mark" title={STATUS_LABEL[s.status]}>
              {s.status === 'pending' ? <span className="mark-empty" /> : <StatusMark kind={s.status} pct={s.pct ?? 0} size={22} />}
              <span className="sr-only">{STATUS_LABEL[s.status]}</span>
            </span>
            <div className="habit-row-main">
              <a className="habit-name" href={href(`/habits/${s.habit.id}`)}>{s.habit.name}</a>
              <div className="habit-meta">
                <span>{habitTargetText(s.habit)}</span>
                {streak && streak.current > 0 && (
                  <span className="streak-chip" title={`Longest: ${plural(streak.longest, 'day')}`}>
                    <IconFlame size={12} /> {streak.current}
                  </span>
                )}
                {s.untracked && <span className="muted">not tracked</span>}
              </div>
            </div>
            <div className="habit-row-control">
              <HabitControl habit={s.habit} date={date} entry={entry} />
            </div>
          </div>
        );
      })}
    </section>
  );
}

/** Completed / partial / missed / to-track as one labelled bar. */
function StatusBreakdown({ summary }: { summary: DaySummary }) {
  const parts = [
    { key: 'completed', label: 'Completed', n: summary.completed, tone: 'good' },
    { key: 'partial', label: 'Partial', n: summary.partial, tone: 'warning' },
    { key: 'missed', label: 'Missed', n: summary.missed, tone: 'critical' },
    { key: 'pending', label: 'To track', n: summary.pending, tone: 'none' },
  ];
  const total = Math.max(1, summary.applicable);
  return (
    <div className="breakdown">
      <div className="breakdown-bar" role="img" aria-label={parts.map((p) => `${p.n} ${p.label.toLowerCase()}`).join(', ')}>
        {parts.filter((p) => p.n > 0).map((p) => (
          <span key={p.key} className={`breakdown-seg tone-${p.tone}`} style={{ flexGrow: p.n / total }} />
        ))}
      </div>
      <ul className="breakdown-legend">
        {parts.map((p) => (
          <li key={p.key} className={p.n === 0 ? 'zero' : ''}>
            <span className={`dot tone-${p.tone}`} />
            <strong>{p.n}</strong> {p.label}
          </li>
        ))}
        <li className="breakdown-rate">{fmtPct(summary.completionRate)} complete</li>
      </ul>
    </div>
  );
}
