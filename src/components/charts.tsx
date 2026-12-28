import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { roundScore, scoreCategory } from '../../shared/scoring.ts';
import { fmtScore, scoreTone } from '../lib/format.ts';

// ------------------------------------------------------------------ tooltip

export interface TooltipState {
  x: number;
  y: number;
  content: ReactNode;
}

/** A hover tooltip positioned relative to a `position: relative` container. */
export function useTooltip() {
  const [tip, setTip] = useState<TooltipState | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const show = (target: Element, content: ReactNode) => {
    const box = containerRef.current?.getBoundingClientRect();
    const r = target.getBoundingClientRect();
    if (!box) return;
    setTip({ x: r.left - box.left + r.width / 2, y: r.top - box.top, content });
  };
  const showAt = (x: number, y: number, content: ReactNode) => setTip({ x, y, content });
  const hide = () => setTip(null);
  const node = tip ? (
    <div className="tooltip" style={{ left: tip.x, top: tip.y }} role="tooltip">
      {tip.content}
    </div>
  ) : null;
  return { containerRef, show, showAt, hide, node };
}

export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    setWidth(Math.floor(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

// --------------------------------------------------------------- score ring

export function ScoreRing({ score, size = 184, caption }: { score: number | null; size?: number; caption?: ReactNode }) {
  const stroke = Math.max(8, Math.round(size / 15));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = score == null ? 0 : roundScore(score) / 100;
  const category = score == null ? null : scoreCategory(score);
  return (
    <div className="score-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={score == null ? 'No score yet' : `Score ${fmtScore(score)} out of 100, ${category!.label}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--ring-track)" strokeWidth={stroke} />
        <circle
          className={`ring-arc tone-stroke-${scoreTone(score)}`}
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="score-ring-center">
        <div className="score-ring-value" style={{ fontSize: size * 0.26 }}>
          {fmtScore(score)}
        </div>
        <div className="score-ring-max">/ 100</div>
        {caption && <div className="score-ring-caption">{caption}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- bar chart

export interface Bar {
  key: string;
  label: string;
  value: number | null;
  tooltip: ReactNode;
  /** draw the value above the bar (use sparingly) */
  showValue?: boolean;
  muted?: boolean;
  active?: boolean;
}

/** Vertical 0–100 bars with an optional threshold line. */
export function BarChart({ bars, height = 160, threshold, onSelect }: { bars: Bar[]; height?: number; threshold?: number; onSelect?: (key: string) => void }) {
  const tt = useTooltip();
  return (
    <div className="bar-chart" ref={tt.containerRef}>
      <div className="bar-plot" style={{ height }}>
        {[0, 50, 100].map((g) => (
          <div key={g} className="bar-grid" style={{ bottom: `${g}%` }}>
            <span>{g}</span>
          </div>
        ))}
        {threshold != null && (
          <div className="bar-threshold" style={{ bottom: `${threshold}%` }}>
            <span>{threshold}</span>
          </div>
        )}
        <div className="bar-cols">
          {bars.map((b) => (
            <button
              key={b.key}
              type="button"
              className={`bar-col ${b.active ? 'active' : ''} ${onSelect ? '' : 'static'}`}
              onMouseEnter={(e) => tt.show(e.currentTarget.querySelector('.bar') ?? e.currentTarget, b.tooltip)}
              onMouseLeave={tt.hide}
              onFocus={(e) => tt.show(e.currentTarget, b.tooltip)}
              onBlur={tt.hide}
              onClick={() => onSelect?.(b.key)}
              aria-label={`${b.label}: ${b.value == null ? 'no score' : fmtScore(b.value)}`}
            >
              {b.value != null && (
                <div className={`bar ${b.muted ? 'muted' : ''}`} style={{ height: `${Math.max(b.value, 1.5)}%` }}>
                  {b.showValue && <span className="bar-value">{Math.round(b.value)}</span>}
                </div>
              )}
            </button>
          ))}
        </div>
      </div>
      <div className="bar-labels">
        {bars.map((b) => (
          <span key={b.key} className={b.active ? 'active' : ''}>{b.label}</span>
        ))}
      </div>
      {tt.node}
    </div>
  );
}

// --------------------------------------------------------------- line chart

export interface LinePoint {
  key: string;
  label: string;
  value: number | null;
}

/** Daily score trend, 0–100, with a crosshair tooltip and threshold line. */
export function LineChart({ points, threshold, height = 220 }: { points: LinePoint[]; threshold?: number; height?: number }) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { top: 12, right: 12, bottom: 26, left: 32 };
  const w = Math.max(width, 200);
  const innerW = w - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const n = points.length;
  const x = (i: number) => pad.left + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - (v / 100) * innerH;

  // Path broken at days without a score.
  let d = '';
  let pen = false;
  points.forEach((p, i) => {
    if (p.value == null) {
      pen = false;
      return;
    }
    d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`;
    pen = true;
  });
  const lone = points.map((p, i) => ({ p, i })).filter(({ p, i }) => p.value != null && points[i - 1]?.value == null && points[i + 1]?.value == null);

  const tickEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(innerW / 70))));
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const i = n <= 1 ? 0 : Math.round(((px - pad.left) / innerW) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };
  const hp = hover != null ? points[hover] : null;

  return (
    <div className="line-chart" ref={wrapRef}>
      {width > 0 && (
        <svg width={w} height={height} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label="Daily score trend">
          {[0, 25, 50, 75, 100].map((g) => (
            <g key={g}>
              <line x1={pad.left} x2={w - pad.right} y1={y(g)} y2={y(g)} className={g === 0 ? 'axis-line' : 'grid-line'} />
              <text x={pad.left - 8} y={y(g)} className="axis-text" textAnchor="end" dominantBaseline="middle">{g}</text>
            </g>
          ))}
          {threshold != null && (
            <g>
              <line x1={pad.left} x2={w - pad.right} y1={y(threshold)} y2={y(threshold)} className="threshold-line" />
            </g>
          )}
          {points.map((p, i) =>
            i % tickEvery === 0 ? (
              <text key={p.key} x={x(i)} y={height - 8} className="axis-text" textAnchor="middle">{p.label}</text>
            ) : null,
          )}
          <path d={d} className="trend-line" />
          {lone.map(({ p, i }) => (
            <circle key={p.key} cx={x(i)} cy={y(p.value!)} r={3} className="trend-dot" />
          ))}
          {hp && (
            <g>
              <line x1={x(hover!)} x2={x(hover!)} y1={pad.top} y2={pad.top + innerH} className="crosshair" />
              {hp.value != null && <circle cx={x(hover!)} cy={y(hp.value)} r={4.5} className="trend-marker" />}
            </g>
          )}
        </svg>
      )}
      {hp && (
        <div className="tooltip" style={{ left: x(hover!), top: hp.value != null ? y(hp.value) - 6 : pad.top }}>
          <strong>{hp.label}</strong>
          <div>{hp.value == null ? 'No score' : `Score ${fmtScore(hp.value)} · ${scoreCategory(hp.value).label}`}</div>
        </div>
      )}
    </div>
  );
}

export function Legend({ items }: { items: { tone: string; label: string }[] }) {
  return (
    <div className="legend">
      {items.map((i) => (
        <span key={i.label} className="legend-item">
          <span className={`legend-swatch cell-${i.tone}`} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- mini ring

/** Small score ring with arbitrary content in the middle. */
export function MiniRing({ score, size = 36, stroke = 3, children }: { score: number | null; size?: number; stroke?: number; children?: ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = score == null ? 0 : roundScore(score) / 100;
  return (
    <span className="mini-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--ring-track)" strokeWidth={stroke} />
        {score != null && (
          <circle
            className={`ring-arc tone-stroke-${scoreTone(score)}`}
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - Math.max(pct, 0.02))}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        )}
      </svg>
      <span className="mini-ring-center">{children}</span>
    </span>
  );
}
