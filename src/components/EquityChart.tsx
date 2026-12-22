import { useId, useMemo, useState, type ReactNode } from 'react';
import type { EquityCurvePoint } from '../utils/TradingEngine';

interface EquityChartProps {
  points: EquityCurvePoint[];
  currency: string;
  title: string;
  description: string;
  controls?: ReactNode;
  footer?: ReactNode;
  onSelectDate?: (date: string) => void;
}

const metrics = ['Balance', 'P&L', 'Return', 'R-multiple', 'Drawdown'] as const;
type Metric = typeof metrics[number];

function geometry(points: EquityCurvePoint[], metric: Metric) {
  const opening = points[0].equity;
  const baseline = metric === 'Balance' ? opening : 0;
  const values = points.map(p => {
    switch (metric) {
      case 'Balance': return p.equity;
      case 'P&L': return Number((p.equity - opening).toFixed(2));
      case 'Return': return p.returnPercent;
      case 'R-multiple': return p.cumulativeR;
      case 'Drawdown': return -p.drawdownPercent;
    }
  });
  let low = baseline;
  let high = baseline;
  let drop = 0;
  let dropPct = 0;
  for (const [i, value] of values.entries()) {
    low = Math.min(low, value);
    high = Math.max(high, value);
    drop = Math.max(drop, points[i].drawdownUsd);
    dropPct = Math.max(dropPct, points[i].drawdownPercent);
  }
  const pad = Math.max(0.03, (high - low) * 0.1);
  const top = high + pad;
  const span = high - low + 2 * pad;
  const y = (value: number) => 100 * (top - value) / span;
  const x = (i: number) => 100 * i / Math.max(1, values.length - 1);
  const flagged = points.filter(p => p.isViolation);
  const line = values.map((value, i) =>
    (i ? 'L' : 'M') + (10 * x(i)).toFixed(3) + ' ' + (3 * y(value)).toFixed(3)).join(' ');
  const zero = y(baseline);
  const area = line + ' L1000 ' + (3 * zero) + ' L0 ' + (3 * zero) + ' Z';
  const ticks = Array.from({ length: 5 }, (_, i) => top - span * i / 4);
  return { x, y, values, flagged, line, area, ticks, zero, drop, dropPct, low, high };
}

export function EquityChart({ points, currency, title, description, controls, footer, onSelectDate }: EquityChartProps) {
  const [selection, setSelection] = useState<Metric>('Balance');
  const [cursor, setCursor] = useState<number | null>(null);
  const gradient = useId();
  const money = useMemo(() => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format, [currency]);
  const start = points[0];
  const last = points[points.length - 1];
  const count = points.length - 1;
  const net = Number((last.equity - start.equity).toFixed(2));
  const available = (m: Metric) => start.equity > 0 || (m !== 'Return' && m !== 'Drawdown');
  const metric = available(selection) ? selection : 'Balance';
  const chart = useMemo(() => geometry(points, metric), [points, metric]);
  const format = (v: number) => {
    const n = Number(v.toFixed(2));
    if (metric === 'Balance' || metric === 'P&L') return money(n);
    return n.toFixed(2) + (metric === 'R-multiple' ? 'R' : '%');
  };
  const index = Math.min(cursor ?? count, count);
  const selected = points[index];
  const value = chart.values[index];
  const sign = (v: number) => v > 0 ? '+' : '';
  const pct = start.equity > 0 ? sign(last.returnPercent) + last.returnPercent.toFixed(2) + '%' : '—';
  const red = '#e05260';
  const green = '#059c78';
  const tone = value < chart.values[0] ? red : green;
  const muted = 'text-stone-500 dark:text-slate-400';
  const dateLabel = (date: string) => new Date(date + 'T12:00:00').toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: start.date.slice(0, 4) !== last.date.slice(0, 4) ? '2-digit' : undefined,
  });
  const inspect = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setCursor(Math.max(0, Math.min(count, Math.round(count * (e.clientX - rect.left) / rect.width))));
  };
  return (
    <section aria-label={title} className="min-w-0 rounded-2xl border border-[#E7E0D6] bg-[#FAF6EE] p-4 sm:p-5 dark:border-[#242D3D] dark:bg-[#131822]">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-bold tracking-tight">{title}</h3>
        {controls}
      </header>
      <p className={'mt-1 text-xs ' + muted}>{description}</p>
      <dl className="my-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
        {[
          ['Opening', money(start.equity)], ['Trading P&L', sign(net) + money(net)],
          ['Closing', money(last.equity)], ['Return', pct],
        ].map(([label, amount], i) => (
          <div key={label}>
            <dt className={'text-xs ' + muted}>{label}</dt>
            <dd className="mt-1 font-mono text-lg font-bold tracking-tight sm:text-xl"
              style={{ color: i % 2 && net ? (net < 0 ? red : green) : undefined }}>{amount}</dd>
          </div>
        ))}
      </dl>
      <div role="group" aria-label="Chart metric" className="flex flex-wrap gap-1 border-b border-stone-300/50 pb-3 dark:border-slate-700">
        {metrics.map(m => (
          <button key={m} type="button" aria-pressed={metric === m} disabled={!available(m)}
            title={available(m) ? m : 'Requires a positive opening balance'}
            className="cursor-pointer rounded-lg px-2 py-1.5 text-xs font-semibold hover:bg-black/5 disabled:opacity-40 aria-pressed:bg-stone-800 aria-pressed:text-white dark:hover:bg-white/10 dark:aria-pressed:bg-slate-200 dark:aria-pressed:text-slate-900"
            onClick={() => { setSelection(m); setCursor(null); }}>{m}</button>
        ))}
      </div>
      {!count ? <p className={'py-12 text-center text-sm ' + muted}>No closed trades in this period.</p> : (
        <>
          <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-xs tabular-nums">
            <span className={muted}>
              {index ? [selected.date, selected.time, '#' + (selected.tradeNumber ?? index), selected.pair, selected.order,
                selected.isViolation ? 'Flagged' : ''].filter(Boolean).join(' · ') : 'Before first close'}
            </span>
            <span className="font-mono font-semibold">
              {metric} <span style={{ color: tone }}>{format(value)}</span>
              {index > 0 && <span className={'ml-3 ' + muted}>Trade {sign(selected.pnl) + money(selected.pnl)}</span>}
            </span>
          </div>
          <div className="relative mr-2 mt-2 mb-9 h-56 sm:h-72" style={{ marginLeft: Math.max(8, ...chart.ticks.map(t => format(t).length + 1)) * 7 }}>
            {chart.ticks.map((tick, i) => (
              <div key={i} className="absolute w-full border-t border-dashed border-stone-300/70 dark:border-slate-700/70" style={{ top: i * 25 + '%' }}>
                <span className={'absolute right-full mr-2 -translate-y-1/2 font-mono text-[11px] ' + muted}>{format(tick)}</span>
              </div>
            ))}
            <div role="slider" tabIndex={0} aria-label={metric + ' by closed trade'} aria-valuemin={0} aria-valuemax={count}
              aria-valuenow={index} aria-valuetext={(index ? selected.date : 'Opening') + ' ' + format(value)}
              className="absolute inset-0 cursor-crosshair touch-pan-y outline-offset-4 focus-visible:outline-emerald-500"
              onPointerMove={inspect} onPointerDown={inspect} onPointerLeave={e => { if (e.pointerType === 'mouse') setCursor(null); }} onBlur={() => setCursor(null)}
              onClick={() => { if (index) onSelectDate?.(selected.date); }}
              onKeyDown={e => {
                if (e.key === 'ArrowLeft') setCursor(Math.max(0, index - 1));
                else if (e.key === 'ArrowRight') setCursor(Math.min(count, index + 1));
                else if (e.key === 'Home') setCursor(0);
                else if (e.key === 'End') setCursor(count);
                else if (e.key === 'Enter' && index) onSelectDate?.(selected.date);
                else return;
                e.preventDefault();
              }}>
              <svg aria-hidden="true" className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 1000 300" preserveAspectRatio="none">
                <defs>
                  <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="300">
                    <stop offset={chart.zero / 100} stopColor={green} />
                    <stop offset={chart.zero / 100} stopColor={red} />
                  </linearGradient>
                </defs>
                <path d={chart.area} fill={'url(#' + gradient + ')'} opacity=".12" />
                <path d={'M0 ' + chart.zero * 3 + ' H1000'} stroke="currentColor" opacity=".45" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
                <path d={chart.line} fill="none" stroke={'url(#' + gradient + ')'} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
              </svg>
              {chart.flagged.map(p => (
                <span key={p.index} aria-hidden="true" className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-white bg-amber-500"
                  style={{ left: chart.x(p.index) + '%', top: chart.y(chart.values[p.index]) + '%' }} />
              ))}
              <div className="absolute inset-y-0 border-l border-dotted border-current/50" style={{ left: chart.x(index) + '%' }} />
              <span className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-sm"
                style={{ left: chart.x(index) + '%', top: chart.y(value) + '%', backgroundColor: tone }} />
            </div>
            <div className={'absolute top-full mt-2 flex w-full justify-between text-[11px] ' + muted}>
              <span>{dateLabel(start.date)}</span><span>{count} {count === 1 ? 'close' : 'closes'}</span><span>{dateLabel(last.date)}</span>
            </div>
          </div>
          <div className={'flex flex-wrap justify-between gap-2 border-t border-stone-300/50 pt-3 text-xs tabular-nums dark:border-slate-700 ' + muted}>
            <span>{metric} low <b>{format(chart.low)}</b> · high <b>{format(chart.high)}</b></span>
            {!!chart.flagged.length && <span><span className="text-amber-500">◆</span> {chart.flagged.length} flagged</span>}
            <span>Max drawdown <b>{money(chart.drop)}{start.equity > 0 && ' (' + chart.dropPct.toFixed(2) + '%)'}</b></span>
          </div>
        </>
      )}
      {footer && <div className={'mt-3 text-xs ' + muted}>{footer}</div>}
    </section>
  );
}
