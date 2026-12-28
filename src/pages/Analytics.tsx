import { useMemo, useState } from 'react';
import {
  averageScore,
  elapsedRange,
  habitPerformance,
  monthlyAverages,
  rangeSummaries,
  trackingStart,
  weeklyAverages,
  yearRange,
} from '../../shared/analytics.ts';
import { addDays, addMonths, eachDay, endOfMonth, maxKey, minKey, parseKey, startOfMonth, startOfWeek, toKey, type DateKey } from '../../shared/dates.ts';
import { scoreCategory } from '../../shared/scoring.ts';
import { overallStreak } from '../../shared/streaks.ts';
import { MonthCalendar, YearHeatmap, type CellInfo } from '../components/calendars.tsx';
import { BarChart, Legend, LineChart } from '../components/charts.tsx';
import { IconArrowDown, IconArrowUp, IconBan, IconChart, IconChevronLeft, IconChevronRight, IconCircleCheck } from '../components/Icons.tsx';
import { Badge, Button, Card, EmptyState, Segmented, Stat } from '../components/ui.tsx';
import { fmtMonth, fmtMonthShort, fmtPct, fmtScore, fmtShort, fmtShortYear, plural, scoreLevel } from '../lib/format.ts';
import { href, navigate } from '../lib/router.ts';
import { useStore } from '../lib/store.tsx';
import { HABIT_LEGEND, habitCell } from './HabitDetail.tsx';

type TrendRange = '30' | '90' | 'year';

const SCORE_LEGEND = [
  { tone: 'none', label: 'No score' },
  { tone: 'l1', label: '0–24' },
  { tone: 'l2', label: '25–49' },
  { tone: 'l3', label: '50–74' },
  { tone: 'l4', label: '75–89' },
  { tone: 'l5', label: '90–100' },
];

function Delta({ now, before }: { now: number | null; before: number | null }) {
  if (now == null || before == null) return <span className="muted">No comparison yet</span>;
  const d = Math.round((now - before) * 10) / 10;
  if (d === 0) return <span className="muted">Same as before</span>;
  return (
    <span className={d > 0 ? 'delta-up' : 'delta-down'}>
      {d > 0 ? <IconArrowUp size={13} /> : <IconArrowDown size={13} />} {Math.abs(d)} pts vs previous
    </span>
  );
}

export function Analytics() {
  const store = useStore();
  const { data, today, index, history } = store;
  const { habits, settings } = data;
  const thisYear = parseKey(today).year;
  const [year, setYear] = useState(thisYear);
  const [month, setMonth] = useState(() => startOfMonth(today));
  const [trend, setTrend] = useState<TrendRange>('30');
  const [showTable, setShowTable] = useState(false);

  const start = useMemo(() => trackingStart(habits, settings), [habits, settings]);
  const yr = yearRange(year);
  const elapsed = elapsedRange(yr.from, yr.to, start, today);

  const yearDays = useMemo(() => rangeSummaries(history, yr.from, yr.to), [history, yr.from, yr.to]);
  const yearAvg = averageScore(yearDays);
  const completedTotal = yearDays.reduce((n, d) => n + d.completed, 0);
  const strongDays = yearDays.filter((d) => d.score != null && d.score >= settings.streakThreshold).length;
  const overall = useMemo(() => overallStreak([...history.values()], settings.streakThreshold), [history, settings.streakThreshold]);
  const perf = useMemo(() => (elapsed ? habitPerformance(habits, index, today, settings, elapsed) : []), [habits, index, today, settings, elapsed?.from, elapsed?.to]);
  const ranked = perf.filter((p) => p.stats.elapsedDays > 0);
  const best = ranked[0];
  const worst = ranked.length > 1 ? ranked[ranked.length - 1] : undefined;
  const longestHabit = perf.reduce<(typeof perf)[number] | undefined>((m, p) => (!m || p.stats.longest > m.stats.longest ? p : m), undefined);

  // Week / month comparisons (always relative to today).
  const wk = startOfWeek(today, settings.weekStart);
  const thisWeekAvg = averageScore(rangeSummaries(history, wk, today));
  const lastWeekAvg = averageScore(rangeSummaries(history, addDays(wk, -7), addDays(wk, -1)));
  const mo = startOfMonth(today);
  const thisMonthAvg = averageScore(rangeSummaries(history, mo, today));
  const lastMonthAvg = averageScore(rangeSummaries(history, addMonths(mo, -1), addDays(mo, -1)));

  const trendPoints = useMemo(() => {
    const to = trend === 'year' ? minKey(yr.to, today) : today;
    const from = trend === 'year' ? yr.from : addDays(today, -(Number(trend) - 1));
    if (from > to) return [];
    return eachDay(from, to).map((d) => ({ key: d, label: fmtShort(d), value: history.get(d)?.score ?? null }));
  }, [trend, history, today, yr.from, yr.to]);

  const weeks = useMemo(() => weeklyAverages(history, today, settings, 12), [history, today, settings]);
  const months = useMemo(() => monthlyAverages(history, year), [history, year]);

  const scoreCell = (d: DateKey): CellInfo => {
    if (d > today) return { tone: 'future', tooltip: <><strong>{fmtShortYear(d)}</strong><div>Upcoming</div></>, label: `${d}: upcoming` };
    const s = history.get(d);
    const score = s?.score ?? null;
    return {
      tone: score == null ? 'none' : `l${scoreLevel(score)}`,
      tooltip: (
        <>
          <strong>{fmtShortYear(d)}</strong>
          <div>{score == null ? 'No score' : `Score ${fmtScore(score)} · ${scoreCategory(score).label}`}</div>
          {s && s.applicable > 0 && <div className="muted">{s.completed}/{s.applicable} habits completed{s.final ? '' : ' so far'}</div>}
        </>
      ),
      label: `${d}: ${score == null ? 'no score' : `score ${fmtScore(score)}`}`,
    };
  };

  const openDay = (d: DateKey) => d <= today && navigate(`/?date=${d}`);

  if (habits.length === 0) {
    return (
      <div className="page">
        <header className="page-header"><div><p className="eyebrow">Insights</p><h1>Analytics</h1></div></header>
        <Card>
          <EmptyState icon={<IconChart size={26} />} title="Nothing to analyse yet" action={<a className="btn btn-primary btn-md" href={href('/habits')}>Add a habit</a>}>
            Track a few days and your trends, calendars and streaks will appear here.
          </EmptyState>
        </Card>
      </div>
    );
  }

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Insights</p>
          <h1>Analytics</h1>
        </div>
        <div className="year-nav">
          <Button size="sm" variant="ghost" icon={<IconChevronLeft />} onClick={() => setYear(year - 1)} aria-label="Previous year" />
          <span className="year-label">{year}</span>
          <Button size="sm" variant="ghost" icon={<IconChevronRight />} onClick={() => setYear(year + 1)} disabled={year > thisYear} aria-label="Next year" />
        </div>
      </header>

      <div className="stat-row">
        <Card><Stat label={`Average score ${year}`} value={fmtScore(yearAvg)} hint={yearAvg != null ? scoreCategory(yearAvg).label : 'No scored days'} /></Card>
        <Card><Stat label="This week" value={fmtScore(thisWeekAvg)} hint={<Delta now={thisWeekAvg} before={lastWeekAvg} />} /></Card>
        <Card><Stat label="This month" value={fmtScore(thisMonthAvg)} hint={<Delta now={thisMonthAvg} before={lastMonthAvg} />} /></Card>
        <Card><Stat label={`Completed habits ${year}`} value={completedTotal.toLocaleString()} hint={`${plural(strongDays, 'day')} scoring ${settings.streakThreshold}+`} /></Card>
        <Card><Stat label="Longest overall streak" value={plural(overall.longest, 'day')} hint={`Current: ${plural(overall.current, 'day')}`} /></Card>
        <Card>
          <Stat
            label="Longest habit streak"
            value={longestHabit && longestHabit.stats.longest > 0 ? plural(longestHabit.stats.longest, 'day') : '—'}
            hint={longestHabit && longestHabit.stats.longest > 0 ? longestHabit.habit.name : 'No streaks yet'}
          />
        </Card>
      </div>

      <Card title={`${year} at a glance`} action={<span className="muted small">Daily score · click a day to open it</span>}>
        <YearHeatmap year={year} weekStart={settings.weekStart} today={today} cell={scoreCell} onSelect={openDay} />
        <div className="card-foot"><Legend items={SCORE_LEGEND} /></div>
      </Card>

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
            weekStart={settings.weekStart}
            today={today}
            onSelect={openDay}
            disabled={(d) => d > today || !history.has(d)}
            day={(d) => {
              const c = scoreCell(d);
              const sc = history.get(d)?.score;
              return {
                mark: sc != null ? <span className={`score-pill cell-${c.tone}`}>{Math.round(sc)}</span> : null,
                tooltip: c.tooltip,
                label: c.label,
              };
            }}
          />
          <div className="card-foot">
            <Legend items={SCORE_LEGEND.slice(1)} />
            <span className="muted small">Avg {fmtScore(averageScore(rangeSummaries(history, month, endOfMonth(month))))}</span>
          </div>
        </Card>

        <Card
          title="Score trend"
          action={
            <div className="inline-nav">
              <Segmented
                label="Trend range"
                value={trend}
                onChange={setTrend}
                options={[
                  { value: '30', label: '30d' },
                  { value: '90', label: '90d' },
                  { value: 'year', label: String(year) },
                ]}
              />
            </div>
          }
        >
          {trendPoints.some((p) => p.value != null) ? (
            showTable ? (
              <div className="table-scroll">
                <table className="table compact">
                  <thead><tr><th>Date</th><th className="num">Score</th><th>Rating</th></tr></thead>
                  <tbody>
                    {[...trendPoints].reverse().filter((p) => p.value != null).map((p) => (
                      <tr key={p.key}><td>{fmtShortYear(p.key)}</td><td className="num">{fmtScore(p.value)}</td><td>{scoreCategory(p.value!).label}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <LineChart points={trendPoints} threshold={settings.streakThreshold} />
            )
          ) : (
            <EmptyState title="No scores in this range" />
          )}
          <div className="card-foot">
            <span className="muted small">Dashed line: streak threshold ({settings.streakThreshold})</span>
            <button type="button" className="link small" onClick={() => setShowTable(!showTable)}>{showTable ? 'Show chart' : 'Show as table'}</button>
          </div>
        </Card>
      </div>

      <div className="grid-two">
        <Card title="Weekly average" action={<span className="muted small">Last 12 weeks</span>}>
          <BarChart
            threshold={settings.streakThreshold}
            bars={weeks.map((w, i) => ({
              key: w.from,
              label: i % 2 === (weeks.length - 1) % 2 ? fmtShort(w.from) : '',
              value: w.average,
              active: i === weeks.length - 1,
              showValue: i === weeks.length - 1 && w.average != null,
              tooltip: (
                <>
                  <strong>{fmtShort(w.from)} – {fmtShort(w.to)}</strong>
                  <div>{w.average == null ? 'No scores' : `Average ${fmtScore(w.average)}`}</div>
                </>
              ),
            }))}
          />
        </Card>
        <Card title="Monthly average" action={<span className="muted small">{year}</span>}>
          <BarChart
            threshold={settings.streakThreshold}
            onSelect={(k) => setMonth(k)}
            bars={months.map((m) => ({
              key: m.from,
              label: fmtMonthShort(m.from).slice(0, 3),
              value: m.average,
              active: m.from === month,
              showValue: m.from === month && m.average != null,
              tooltip: (
                <>
                  <strong>{fmtMonth(m.from)}</strong>
                  <div>{m.average == null ? 'No scores' : `Average ${fmtScore(m.average)}`}</div>
                </>
              ),
            }))}
          />
        </Card>
      </div>

      <Card title={`Habit performance · ${year}`} action={elapsed && <span className="muted small">{fmtShortYear(maxKey(elapsed.from, yr.from))} – {fmtShortYear(elapsed.to)}</span>}>
        {perf.length === 0 ? (
          <EmptyState title="No tracked days in this year" />
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Habit</th>
                  <th className="num">Completion</th>
                  <th className="num">Successful</th>
                  <th className="num hide-sm">Partial</th>
                  <th className="num hide-sm">Missed</th>
                  <th className="num">Current streak</th>
                  <th className="num">Longest</th>
                </tr>
              </thead>
              <tbody>
                {perf.map((p) => (
                  <tr key={p.habit.id} className="clickable" onClick={() => navigate(`/habits/${p.habit.id}`)}>
                    <td>
                      <div className="table-habit">
                        {p.habit.category === 'dont' ? <IconBan size={14} /> : <IconCircleCheck size={14} />}
                        <span>{p.habit.name}</span>
                        {p === best && <Badge tone="good">Best</Badge>}
                        {p === worst && <Badge tone="critical">Needs focus</Badge>}
                        {!p.habit.active && <Badge>Paused</Badge>}
                      </div>
                    </td>
                    <td className="num">
                      <div className="table-bar">
                        <div className="table-bar-track"><div className="table-bar-fill" style={{ width: `${p.stats.completionRate ?? 0}%` }} /></div>
                        {fmtPct(p.stats.completionRate)}
                      </div>
                    </td>
                    <td className="num">{p.stats.successDays}</td>
                    <td className="num hide-sm">{p.stats.partialDays}</td>
                    <td className="num hide-sm">{p.stats.missedDays}</td>
                    <td className="num">{p.stats.current}</td>
                    <td className="num">{p.stats.longest}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={`Habit calendars · ${year}`} action={<Legend items={HABIT_LEGEND} />}>
        <div className="habit-calendars">
          {habits
            .filter((h) => h.periods.some((p) => p.start <= toKey(year, 12, 31) && (p.end === null || p.end >= toKey(year, 1, 1))))
            .map((h) => (
              <div key={h.id} className="habit-calendar">
                <a className="habit-calendar-name" href={href(`/habits/${h.id}`)}>
                  {h.category === 'dont' ? <IconBan size={13} /> : <IconCircleCheck size={13} />} {h.name}
                </a>
                <YearHeatmap compact year={year} weekStart={settings.weekStart} today={today} cell={(d) => habitCell(h, d, today, store)} />
              </div>
            ))}
        </div>
      </Card>
    </div>
  );
}
