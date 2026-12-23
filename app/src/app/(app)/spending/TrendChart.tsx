'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

// Month-by-month lines: food sales, food cost (food purchases) and what's left after food cost.
// Values arrive as numbers for drawing only; every number shown as text was formatted on the server from exact decimals.
export type TrendPoint = {
  month: string; label: string; short: string;
  sales: number | null; cost: number | null; left: number | null;
  salesText: string; costText: string; leftText: string; pctText: string; invoices: number;
};
type SeriesKey = 'sales' | 'cost' | 'left';
const SERIES: { key: SeriesKey; name: string; color: string; dash?: string }[] = [
  { key: 'sales', name: 'Food sales', color: '#5c9bff' },
  { key: 'cost', name: 'Food cost', color: '#ff8026', dash: '6 5' },
  { key: 'left', name: 'Left after food cost', color: '#00e6b8' },
];

const W = 760, H = 280, L = 58, R = 128, T = 16, B = 34;

function niceMax(v: number) {
  if (v <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * p).find((m) => m >= v * 1.08) ?? v * 1.2;
}
const axisMoney = (v: number) => (Math.abs(v) >= 1000 ? `$${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : `$${Math.round(v)}`);

export function TrendChart({ points, selected, salesVisible }: { points: TrendPoint[]; selected: string; salesVisible: boolean }) {
  const router = useRouter();
  const [hover, setHover] = useState<number | null>(null);
  const [hidden, setHidden] = useState<Set<SeriesKey>>(new Set());
  const series = SERIES.filter((s) => salesVisible || s.key === 'cost');

  const { x, y, min, ticks } = useMemo(() => {
    const vals = points.flatMap((p) => series.filter((s) => !hidden.has(s.key)).map((s) => p[s.key])).filter((v): v is number => v !== null);
    const mx = niceMax(Math.max(0, ...vals));
    const mn = Math.min(0, ...vals) < 0 ? -niceMax(-Math.min(0, ...vals)) : 0;
    const step = (W - L - R) / Math.max(1, points.length - 1);
    return {
      max: mx, min: mn,
      x: (i: number) => L + i * step,
      y: (v: number) => T + (1 - (v - mn) / (mx - mn)) * (H - T - B),
      ticks: [0, 0.25, 0.5, 0.75, 1].map((f) => mn + f * (mx - mn)),
    };
  }, [points, hidden, series]);

  // A line breaks where a month has no value (e.g. no sales imported): never drawn as $0.
  const path = (key: SeriesKey) => {
    let d = '', open = false;
    points.forEach((p, i) => {
      const v = p[key];
      if (v === null) { open = false; return; }
      d += `${open ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      open = true;
    });
    return d;
  };
  const lastIndex = (key: SeriesKey) => { for (let i = points.length - 1; i >= 0; i--) if (points[i][key] !== null) return i; return -1; };
  const salesArea = () => {
    const idx = points.map((p, i) => (p.sales !== null ? i : -1)).filter((i) => i >= 0);
    if (idx.length < 2) return '';
    return `M${x(idx[0])},${y(Math.max(0, min))}` + idx.map((i) => `L${x(i)},${y(points[i].sales!)}`).join('') + `L${x(idx.at(-1)!)},${y(Math.max(0, min))}Z`;
  };
  const toggle = (k: SeriesKey) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const hp = hover !== null ? points[hover] : null;
  // Line-end labels, pushed apart so they never overlap (at least 15px between them).
  const labels = (() => {
    const ls = series.filter((s) => !hidden.has(s.key)).map((s) => { const i = lastIndex(s.key); return i < 0 ? null : { key: s.key, x: x(i) + 10, y: y(points[i][s.key]!) + 4 }; })
      .filter((l): l is { key: SeriesKey; x: number; y: number } => l !== null).sort((a, b) => a.y - b.y);
    for (let i = 1; i < ls.length; i++) if (ls[i].y - ls[i - 1].y < 15) ls[i].y = ls[i - 1].y + 15;
    return new Map(ls.map((l) => [l.key, l]));
  })();

  return (
    <div className="trend">
      <div className="trend-legend" role="group" aria-label="Show or hide lines">
        {series.map((s) => (
          <button key={s.key} type="button" className={`legend-btn${hidden.has(s.key) ? ' off' : ''}`} aria-pressed={!hidden.has(s.key)} onClick={() => toggle(s.key)}>
            <svg width="22" height="8" aria-hidden="true"><line x1="1" y1="4" x2="21" y2="4" stroke={s.color} strokeWidth="2.5" strokeDasharray={s.dash} strokeLinecap="round" /></svg>
            {s.name}
          </button>
        ))}
      </div>
      <div className="trend-plot" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} className="trend-svg" role="img" aria-label="Food sales, food cost and what's left after food cost by month. The table below has every value.">
          <defs>
            <linearGradient id="salesFill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#5c9bff" stopOpacity=".16" />
              <stop offset="100%" stopColor="#5c9bff" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - R + 8} y1={y(t)} y2={y(t)} className={t === 0 ? 'zero' : 'grid'} />
              <text x={L - 10} y={y(t) + 4} textAnchor="end" className="axis">{axisMoney(t)}</text>
            </g>
          ))}
          {points.map((p, i) => (
            <text key={p.month} x={x(i)} y={H - 10} textAnchor="middle" className={`axis${p.month === selected ? ' sel' : ''}`}>{p.short}</text>
          ))}
          {hp && <line x1={x(hover!)} x2={x(hover!)} y1={T} y2={H - B} className="crosshair" />}
          {salesVisible && !hidden.has('sales') && <path d={salesArea()} fill="url(#salesFill)" />}
          {series.filter((s) => !hidden.has(s.key)).map((s) => {
            const li = lastIndex(s.key);
            return (
              <g key={s.key}>
                <path d={path(s.key)} fill="none" stroke={s.color} strokeWidth="2.5" strokeDasharray={s.dash} strokeLinejoin="round" strokeLinecap="round" className="trend-line" />
                {points.map((p, i) => p[s.key] !== null && (
                  <circle key={i} cx={x(i)} cy={y(p[s.key]!)} r={hover === i ? 5 : p.month === selected ? 4 : 0} fill="#1f2937" stroke={s.color} strokeWidth="2.5" />
                ))}
                {li >= 0 && labels.get(s.key) && <text x={labels.get(s.key)!.x} y={labels.get(s.key)!.y} className="end-label" fill={s.color}>{s.name}</text>}
              </g>
            );
          })}
          {/* Hit areas: hover shows the month, click opens its breakdown below. */}
          {points.map((p, i) => (
            <rect key={p.month} x={x(i) - (W - L - R) / Math.max(1, points.length - 1) / 2} y={T} width={(W - L - R) / Math.max(1, points.length - 1)} height={H - T - B}
              fill="transparent" style={{ cursor: 'pointer' }} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)}
              onClick={() => router.push(`/spending?month=${p.month}`, { scroll: false })} />
          ))}
        </svg>
        {hp && (
          <div className={`trend-tip${x(hover!) / W < 0.25 ? ' at-left' : x(hover!) / W > 0.7 ? ' at-right' : ''}`} style={{ left: `${(x(hover!) / W) * 100}%` }}>
            <strong>{hp.label}</strong>
            {salesVisible && <span><i style={{ background: '#5c9bff' }} />Food sales <b>{hp.salesText}</b></span>}
            <span><i style={{ background: '#ff8026' }} />Food cost <b>{hp.costText}</b></span>
            {salesVisible && <span><i style={{ background: '#00e6b8' }} />Left after food cost <b>{hp.leftText}</b></span>}
            {salesVisible && <span className="tip-pct">Food cost {hp.pctText} of food sales</span>}
          </div>
        )}
      </div>
    </div>
  );
}
