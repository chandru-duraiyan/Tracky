/**
 * Custom date picker: a button that opens a small month calendar.
 * Replaces the browser's native picker so it matches the rest of the app.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { addDays, addMonths, eachDay, endOfMonth, parseKey, startOfMonth, startOfWeek, toKey, type DateKey } from '../../shared/dates.ts';
import { fmtMonth, fmtMonthShort, fmtShortYear } from '../lib/format.ts';
import { IconCalendar, IconChevronDown, IconChevronLeft, IconChevronRight } from './Icons.tsx';

const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const POP_WIDTH = 296;

export interface DatePickerProps {
  value: DateKey | '';
  onChange: (date: DateKey | '') => void;
  today: DateKey;
  weekStart: number;
  /** latest / earliest selectable day */
  max?: DateKey;
  min?: DateKey;
  clearable?: boolean;
  placeholder?: string;
  id?: string;
  ariaLabel?: string;
  /** which edge of the button the calendar lines up with */
  align?: 'left' | 'right';
  size?: 'sm' | 'md';
  /** optional coloured dot under a day (e.g. that day's score) */
  dayTone?: (date: DateKey) => string | null;
  dayTitle?: (date: DateKey) => string | undefined;
}

export function DatePicker({
  value,
  onChange,
  today,
  weekStart,
  max,
  min,
  clearable = false,
  placeholder = 'Select date',
  id,
  ariaLabel,
  align = 'left',
  size = 'md',
  dayTone,
  dayTitle,
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'days' | 'months'>('days');
  const [cursor, setCursor] = useState<DateKey>(() => startOfMonth(value || today));
  const [focusDate, setFocusDate] = useState<DateKey | null>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const disabled = (d: DateKey) => (max !== undefined && d > max) || (min !== undefined && d < min);

  const openPicker = () => {
    const start = value || (max && today > max ? max : today);
    setCursor(startOfMonth(start));
    setView('days');
    setFocusDate(start);
    setStyle({ visibility: 'hidden' });
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };
  const pick = (d: DateKey | '') => {
    onChange(d);
    close();
  };

  // Place the calendar under the button, or above it when there is no room.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const t = triggerRef.current?.getBoundingClientRect();
      const pop = popRef.current;
      if (!t || !pop) return;
      const h = pop.offsetHeight;
      let left = align === 'right' ? t.right - POP_WIDTH : t.left;
      left = Math.max(8, Math.min(left, window.innerWidth - POP_WIDTH - 8));
      let top = t.bottom + 6;
      if (top + h > window.innerHeight - 8 && t.top - h - 6 > 8) top = t.top - h - 6;
      setStyle({ top, left, visibility: 'visible' });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, align, view, cursor]);

  // Close on outside click or Escape (captured so an open dialog stays open).
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!popRef.current?.contains(target) && !triggerRef.current?.contains(target)) close(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  // Keyboard focus follows the arrow keys.
  useEffect(() => {
    if (!open || !focusDate || view !== 'days') return;
    popRef.current?.querySelector<HTMLElement>(`[data-date="${focusDate}"]`)?.focus();
  }, [open, focusDate, cursor, view]);

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const current = (document.activeElement as HTMLElement | null)?.dataset.date;
    if (!delta || !current) return;
    e.preventDefault();
    e.stopPropagation();
    const next = addDays(current, delta);
    if (disabled(next)) return;
    if (startOfMonth(next) !== cursor) setCursor(startOfMonth(next));
    setFocusDate(next);
  };

  const { year } = parseKey(cursor);
  const gridStart = startOfWeek(cursor, weekStart);
  const days = eachDay(gridStart, addDays(gridStart, 41)); // always six rows, so the height never jumps
  const headers = Array.from({ length: 7 }, (_, i) => (i + weekStart) % 7);

  const prevMonth = addMonths(cursor, -1);
  const nextMonth = addMonths(cursor, 1);
  const canPrev = view === 'days' ? !(min && endOfMonth(prevMonth) < min) : !(min && toKey(year - 1, 12, 31) < min);
  const canNext = view === 'days' ? !(max && nextMonth > max) : !(max && toKey(year + 1, 1, 1) > max);
  const step = (dir: -1 | 1) => {
    setFocusDate(null);
    setCursor(view === 'days' ? addMonths(cursor, dir) : toKey(year + dir, parseKey(cursor).month, 1));
  };
  const todayAllowed = !disabled(today);

  return (
    <>
      <button
        type="button"
        id={id}
        ref={triggerRef}
        className={`datepicker-trigger size-${size} ${open ? 'open' : ''} ${value ? '' : 'empty'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel ? `${ariaLabel}: ${value ? fmtShortYear(value) : 'none'}` : undefined}
        onClick={() => (open ? close() : openPicker())}
      >
        <IconCalendar size={15} />
        <span>{value ? fmtShortYear(value) : placeholder}</span>
      </button>

      {open &&
        createPortal(
          <div className="datepicker-pop" ref={popRef} style={style} role="dialog" aria-label={ariaLabel ?? 'Choose a date'}>
            <div className="dp-header">
              <button type="button" className="dp-title" onClick={() => setView(view === 'days' ? 'months' : 'days')} aria-label="Change month and year">
                {view === 'days' ? fmtMonth(cursor) : year}
                <IconChevronDown size={14} className={view === 'months' ? 'flipped' : ''} />
              </button>
              <div className="dp-nav">
                <button type="button" onClick={() => step(-1)} disabled={!canPrev} aria-label={view === 'days' ? 'Previous month' : 'Previous year'}>
                  <IconChevronLeft size={16} />
                </button>
                <button type="button" onClick={() => step(1)} disabled={!canNext} aria-label={view === 'days' ? 'Next month' : 'Next year'}>
                  <IconChevronRight size={16} />
                </button>
              </div>
            </div>

            {view === 'days' ? (
              <div className="dp-grid" onKeyDown={onGridKey}>
                {headers.map((h) => (
                  <span key={h} className="dp-weekday" title={WEEKDAY_NAMES[h]}>{WEEKDAY_LETTERS[h]}</span>
                ))}
                {days.map((d) => {
                  const outside = startOfMonth(d) !== cursor;
                  const off = disabled(d);
                  const tone = !off && !outside ? dayTone?.(d) : null;
                  return (
                    <button
                      key={d}
                      type="button"
                      data-date={d}
                      className={`dp-day ${outside ? 'outside' : ''} ${d === today ? 'is-today' : ''} ${d === value ? 'selected' : ''}`}
                      disabled={off}
                      tabIndex={d === (focusDate ?? value ?? today) ? 0 : -1}
                      aria-label={fmtShortYear(d)}
                      aria-pressed={d === value}
                      title={dayTitle?.(d)}
                      onClick={() => pick(d)}
                    >
                      {parseKey(d).day}
                      {tone && <span className={`dp-dot tone-${tone}`} />}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="dp-months">
                {Array.from({ length: 12 }, (_, i) => toKey(year, i + 1, 1)).map((m) => {
                  const off = (max !== undefined && m > max) || (min !== undefined && endOfMonth(m) < min);
                  return (
                    <button
                      key={m}
                      type="button"
                      className={`dp-month ${m === startOfMonth(today) ? 'is-today' : ''} ${value && m === startOfMonth(value) ? 'selected' : ''}`}
                      disabled={off}
                      onClick={() => {
                        setCursor(m);
                        setView('days');
                      }}
                    >
                      {fmtMonthShort(m)}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="dp-footer">
              {clearable && value ? (
                <button type="button" className="dp-link" onClick={() => pick('')}>Clear</button>
              ) : (
                <span />
              )}
              <button type="button" className="dp-link strong" disabled={!todayAllowed} onClick={() => pick(today)}>Today</button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
