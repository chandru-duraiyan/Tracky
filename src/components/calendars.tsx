/**
 * GitHub-style year heatmap and a monthly calendar grid. Both are generic:
 * callers decide each day's tone (CSS class suffix), tooltip and content.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { addDays, daysInMonth, eachDay, parseKey, startOfWeek, toKey, type DateKey } from '../../shared/dates.ts';
import { fmtMonthShort } from '../lib/format.ts';
import { useTooltip, useWidth } from './charts.tsx';

export interface CellInfo {
  /** CSS suffix: cell-<tone> */
  tone: string;
  tooltip: ReactNode;
  label: string;
  /** habit cells only: which status glyph to draw, and progress for partial days */
  kind?: MarkKind;
  pct?: number;
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function YearHeatmap({
  year,
  weekStart,
  cell,
  onSelect,
  compact = false,
  today,
}: {
  year: number;
  weekStart: number;
  /** outlines today's cell */
  today?: DateKey;
  cell: (date: DateKey) => CellInfo;
  onSelect?: (date: DateKey) => void;
  compact?: boolean;
}) {
  const tt = useTooltip();
  const [fitRef, available] = useWidth<HTMLDivElement>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const first = toKey(year, 1, 1);
  const last = toKey(year, 12, 31);
  const gridStart = startOfWeek(first, weekStart);
  const weeks: DateKey[][] = [];
  for (let w = gridStart; w <= last; w = addDays(w, 7)) weeks.push(eachDay(w, addDays(w, 6)));

  // Cells scale to fill the card; below a minimum the grid scrolls instead.
  const left = compact ? 0 : 30;
  const gap = compact ? 2 : 3;
  const fit = available ? Math.floor((available - left) / weeks.length) - gap : 0;
  const size = Math.max(compact ? 7 : 8, Math.min(compact ? 12 : 15, fit || (compact ? 10 : 12)));
  const step = size + gap;
  const top = compact ? 0 : 18;
  const width = left + weeks.length * step;
  const height = top + 7 * step;

  // Month label at the first week containing the 1st of each month.
  const monthLabels: { x: number; label: string }[] = [];
  weeks.forEach((days, i) => {
    const firstOfMonth = days.find((d) => d.endsWith('-01') && d.startsWith(String(year)));
    if (firstOfMonth) monthLabels.push({ x: left + i * step, label: fmtMonthShort(firstOfMonth) });
  });

  // When it has to scroll, show today (or the year's last weeks).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const cell = el.querySelector<HTMLElement>('.hm-cell.is-today');
    el.scrollLeft = cell ? cell.offsetLeft - el.clientWidth + cell.offsetWidth * 4 : el.scrollWidth;
  }, [year, available]);

  return (
    <div className="heatmap" ref={tt.containerRef}>
      <div className="heatmap-scroll" ref={(el) => { scrollRef.current = el; (fitRef as { current: HTMLDivElement | null }).current = el; }}>
        <svg width={width} height={height} role="grid" aria-label={`Activity in ${year}`}>
          {!compact &&
            monthLabels.map((m) => (
              <text key={m.label} x={m.x} y={11} className="axis-text">{m.label}</text>
            ))}
          {!compact &&
            [1, 3, 5].map((row) => (
              <text key={row} x={0} y={top + row * step + size - 2} className="axis-text">
                {WEEKDAY_NAMES[(row + weekStart) % 7]}
              </text>
            ))}
          {weeks.map((days, wi) =>
            days.map((d, di) => {
              if (d < first || d > last) return null;
              const info = cell(d);
              return (
                <rect
                  key={d}
                  x={left + wi * step}
                  y={top + di * step}
                  width={size}
                  height={size}
                  rx={compact ? 2 : 2.5}
                  className={`hm-cell cell-${info.tone} ${onSelect ? 'clickable' : ''} ${d === today ? 'is-today' : ''}`}
                  tabIndex={onSelect ? 0 : -1}
                  aria-label={info.label}
                  onMouseEnter={(e) => tt.show(e.currentTarget, info.tooltip)}
                  onMouseLeave={tt.hide}
                  onFocus={(e) => tt.show(e.currentTarget, info.tooltip)}
                  onBlur={tt.hide}
                  onClick={() => onSelect?.(d)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onSelect?.(d)}
                />
              );
            }),
          )}
        </svg>
      </div>
      {tt.node}
    </div>
  );
}

export interface DayContent {
  /** the mark drawn under the day number (status glyph, score pill…) */
  mark?: ReactNode;
  tooltip?: ReactNode;
  label?: string;
}

/**
 * Month grid in full weeks. Days of neighbouring months are shown faded so
 * every row is complete; today's number is filled in.
 */
export function MonthCalendar({
  month,
  weekStart,
  today,
  day,
  onSelect,
  disabled,
  selected,
}: {
  /** any date inside the month */
  month: DateKey;
  weekStart: number;
  today: DateKey;
  day: (date: DateKey) => DayContent;
  onSelect?: (date: DateKey) => void;
  disabled?: (date: DateKey) => boolean;
  selected?: DateKey | null;
}) {
  const tt = useTooltip();
  const { year, month: m } = parseKey(month);
  const first = toKey(year, m, 1);
  const last = toKey(year, m, daysInMonth(year, m));
  const gridStart = startOfWeek(first, weekStart);
  const gridEnd = addDays(startOfWeek(last, weekStart), 6);
  const days = eachDay(gridStart, gridEnd);
  const headers = Array.from({ length: 7 }, (_, i) => (i + weekStart) % 7);
  return (
    <div className="month-cal" ref={tt.containerRef}>
      <div className="month-cal-grid" role="grid" aria-label="Month calendar">
        {headers.map((h) => (
          <div key={h} className={`month-cal-head ${h === 0 || h === 6 ? 'weekend' : ''}`}>{WEEKDAY_NAMES[h]}</div>
        ))}
        {days.map((d) => {
          const outside = d < first || d > last;
          if (outside) {
            return (
              <div key={d} className="month-cal-day outside" aria-hidden="true">
                <span className="month-cal-num">{parseKey(d).day}</span>
              </div>
            );
          }
          const content = day(d);
          const off = (disabled?.(d) ?? false) || !onSelect;
          return (
            <button
              key={d}
              type="button"
              className={`month-cal-day ${d === today ? 'is-today' : ''} ${d > today ? 'is-future' : ''} ${d === selected ? 'is-selected' : ''}`}
              disabled={off}
              aria-label={content.label ?? d}
              onClick={() => onSelect?.(d)}
              onMouseEnter={(e) => content.tooltip && tt.show(e.currentTarget, content.tooltip)}
              onMouseLeave={tt.hide}
              onFocus={(e) => content.tooltip && tt.show(e.currentTarget, content.tooltip)}
              onBlur={tt.hide}
            >
              <span className="month-cal-num">{parseKey(d).day}</span>
              <span className="month-cal-mark">{content.mark}</span>
            </button>
          );
        })}
      </div>
      {tt.node}
    </div>
  );
}

export type MarkKind = 'completed' | 'partial' | 'missed' | 'untracked' | 'pending' | 'off' | 'future';

/**
 * Status glyph for one habit-day: a filled check / cross, a progress ring
 * for partial days, or a hollow ring when nothing was tracked.
 */
export function StatusMark({ kind, pct = 0, size = 22 }: { kind: MarkKind; pct?: number; size?: number }) {
  if (kind === 'off' || kind === 'future') return null;
  const r = size / 2 - 2;
  const c = 2 * Math.PI * r;
  const mid = size / 2;
  return (
    <svg className={`status-mark mark-${kind}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      {kind === 'completed' && (
        <>
          <circle cx={mid} cy={mid} r={mid} className="mark-fill" />
          <path d={`M${mid - 4.5} ${mid + 0.3} l3 3 l6 -6.4`} className="mark-glyph" />
        </>
      )}
      {kind === 'missed' && (
        <>
          <circle cx={mid} cy={mid} r={mid} className="mark-fill" />
          <path d={`M${mid - 3.6} ${mid - 3.6} l7.2 7.2 M${mid + 3.6} ${mid - 3.6} l-7.2 7.2`} className="mark-glyph" />
        </>
      )}
      {kind === 'partial' && (
        <>
          <circle cx={mid} cy={mid} r={r} className="mark-track" />
          <circle
            cx={mid}
            cy={mid}
            r={r}
            className="mark-arc"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - Math.max(0.08, Math.min(1, pct / 100)))}
            transform={`rotate(-90 ${mid} ${mid})`}
          />
        </>
      )}
      {(kind === 'untracked' || kind === 'pending') && <circle cx={mid} cy={mid} r={r} className="mark-hollow" />}
    </svg>
  );
}
