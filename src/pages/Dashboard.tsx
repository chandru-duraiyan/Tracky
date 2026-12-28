import { useEffect, useMemo, useState } from 'react';
import { weekReport } from '../../shared/analytics.ts';
import { addDays, isValidKey, parseKey, type DateKey } from '../../shared/dates.ts';
import { entryKey, scoreCategory, summarizeDay, type HabitDayState } from '../../shared/scoring.ts';
import { habitStats, overallStreak, type HabitStats } from '../../shared/streaks.ts';
import type { Entry } from '../../shared/types.ts';
import { BarChart, MiniRing, ScoreRing } from '../components/charts.tsx';
import { DatePicker } from '../components/DatePicker.tsx';
import { HabitControl } from '../components/HabitControl.tsx';
import { HabitForm } from '../components/HabitForm.tsx';
import { IconBan, IconChevronLeft, IconChevronRight, IconCircleCheck, IconFlame, IconPlus, IconTrophy } from '../components/Icons.tsx';
import { Badge, Button, Card, EmptyState, Stat } from '../components/ui.tsx';
import { fmtDay, fmtPct, fmtScore, fmtShort, fmtWeekday, habitTargetText, motivation, plural, scoreTone, STATUS_LABEL } from '../lib/format.ts';
import { href, navigate, useRoute } from '../lib/router.ts';
import { useStore } from '../lib/store.tsx';

const STATUS_TONE = { completed: 'good', partial: 'warning', missed: 'critical', pending: 'none' } as const;

export function Dashboard() {
  const { data, today, index, history } = useStore();
  const { query } = useRoute();
  const { habits, settings } = data;
  const [creating, setCreating] = useState(false);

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
                <MiniRing score={d.future ? null : d.score} size={38}>{parseKey(d.date).day}</MiniRing>
                <span className="week-day-score">{d.future ? '' : fmtScore(d.score)}</span>
              </button>
            ))}
          </div>

          <div className="grid-overview">
            <Card className="overview-card">
              <div className="overview">
                <ScoreRing score={summary.score} caption={category ? <span className={`tone-text-${scoreTone(summary.score)}`}>{category.label}</span> : 'Not started'} />
                <div className="overview-stats">
                  <h2 className="card-title">{isToday ? 'Today’s score' : 'Daily score'}</h2>
                  <p className="muted small">
                    {summary.applicable === 0
                      ? 'No habits were active on this day.'
                      : summary.pending > 0
                        ? `Live score from ${summary.applicable - summary.pending} of ${summary.applicable} habits · ${summary.pending} still to track`
                        : isToday
                          ? 'Every habit is tracked for today.'
                          : 'Final score for this day.'}
                  </p>
                  <div className="stat-grid four">
                    <Stat label="Completed" value={summary.completed} tone="good" />
                    <Stat label="Partial" value={summary.partial} tone="warning" />
                    <Stat label="Missed" value={summary.missed} tone="critical" />
                    <Stat label="Completion" value={fmtPct(summary.completionRate)} hint={`${summary.completed} of ${summary.applicable} habits`} />
                  </div>
                </div>
              </div>
            </Card>

            <div className="overview-side">
              <Card title="Overall streak">
                <div className="streak-pair">
                  <div>
                    <div className="big-number"><IconFlame size={22} className="flame" />{overall.current}</div>
                    <div className="muted small">current {overall.current === 1 ? 'day' : 'days'}</div>
                  </div>
                  <div>
                    <div className="big-number subtle"><IconTrophy size={20} />{overall.longest}</div>
                    <div className="muted small">longest</div>
                  </div>
                </div>
                <p className="muted small">Days in a row scoring {settings.streakThreshold}+</p>
              </Card>
              <Card className="motivation">
                <p className="quote">“{motivation(date, summary.score, activeCount, overall.current)}”</p>
              </Card>
            </div>
          </div>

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
                <Stat label="Successful habits" value={week.successfulHabits} hint="habit-days completed" />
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
  return (
    <div className="checklist-group">
      <div className="checklist-group-title">{title}</div>
      {states.map((s) => {
        const streak = streaks.get(s.habit.id);
        return (
          <div key={s.habit.id} className={`habit-row status-${s.status}`}>
            <span className={`status-dot tone-${STATUS_TONE[s.status]}`} title={STATUS_LABEL[s.status]} />
            <div className="habit-row-main">
              <a className="habit-name" href={href(`/habits/${s.habit.id}`)}>{s.habit.name}</a>
              <div className="habit-meta">
                <Badge tone={s.habit.category} icon={s.habit.category === 'dont' ? <IconBan size={12} /> : <IconCircleCheck size={12} />}>
                  {s.habit.category === 'dont' ? 'Don’t' : 'Do'}
                </Badge>
                <span>{habitTargetText(s.habit)}</span>
                {streak && streak.current > 0 && (
                  <span className="streak-chip" title={`Longest: ${plural(streak.longest, 'day')}`}>
                    <IconFlame size={13} /> {plural(streak.current, 'day')}
                  </span>
                )}
                {s.untracked && <span className="muted">not tracked</span>}
              </div>
            </div>
            <div className="habit-row-control">
              <HabitControl habit={s.habit} date={date} entry={getEntry(s.habit.id)} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
