/**
 * Small SVG charts (line and horizontal bars) with hover and touch tooltips.
 * They replace a chart library that weighed ~125 KB gzip, so Overview opens fast on phones.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { dayLabel, money } from '../../lib/format.ts';

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e!.contentRect.width)));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** 0, nice steps, a top that covers max */
function ticks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(Math.round(v * 100) / 100);
  if (out[out.length - 1]! < max) out.push(out[out.length - 1]! + step);
  return out;
}
const shortMoney = (c: number) => (c >= 100_000 ? `$${(c / 100_000).toFixed(c % 100_000 ? 1 : 0)}k` : `$${Math.round(c / 100)}`);

function Tip({ x, y, w, children }: { x: number; y: number; w: number; children: ReactNode }) {
  const left = Math.min(Math.max(x - 70, 0), Math.max(0, w - 140));
  return (
    <div className="pointer-events-none absolute z-10 w-[140px] rounded-sm border border-line bg-card px-2.5 py-1.5 text-[12px] shadow-md" style={{ left, top: Math.max(0, y - 58) }}>
      {children}
    </div>
  );
}

interface Series {
  key: string;
  label: string;
  color: string;
  format?: (v: number) => string;
}

function LineChart({ rows, series, yFormat }: { rows: Record<string, unknown>[]; series: Series[]; yFormat: (v: number) => string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const height = 240;
  const pad = { l: 48, r: 12, t: 12, b: 26 };
  const W = Math.max(0, width - pad.l - pad.r);
  const H = height - pad.t - pad.b;
  const max = useMemo(() => Math.max(0, ...rows.flatMap((r) => series.map((s) => Number(r[s.key] ?? 0)))), [rows, series]);
  const ys = ticks(max);
  const top = ys[ys.length - 1] || 1;
  const x = (i: number) => (rows.length <= 1 ? W / 2 : (i / (rows.length - 1)) * W);
  const y = (v: number) => H - (v / top) * H;
  const every = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor(W / 64))));

  function pick(clientX: number) {
    const rect = ref.current!.getBoundingClientRect();
    const px = clientX - rect.left - pad.l;
    const i = rows.length <= 1 ? 0 : Math.round((px / W) * (rows.length - 1));
    setHover(Math.min(rows.length - 1, Math.max(0, i)));
  }

  return (
    <div ref={ref} className="relative h-full w-full select-none" onPointerMove={(e) => pick(e.clientX)} onPointerDown={(e) => pick(e.clientX)} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={`${series.map((s) => s.label).join(' and ')} by day`}>
          <g transform={`translate(${pad.l},${pad.t})`}>
            {ys.map((t) => (
              <g key={t}>
                <line x1={0} x2={W} y1={y(t)} y2={y(t)} stroke="#ecebe8" />
                <text x={-8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="#6b6a70">
                  {yFormat(t)}
                </text>
              </g>
            ))}
            {rows.map((r, i) =>
              // every Nth day, plus the last one unless it would crowd its neighbour
              i % every === 0 || (i === rows.length - 1 && i % every >= every / 2) ? (
                <text key={i} x={x(i)} y={H + 18} textAnchor={rows.length > 1 && i === 0 ? 'start' : rows.length > 1 && i === rows.length - 1 ? 'end' : 'middle'} fontSize={11} fill="#6b6a70">
                  {dayLabel(String(r.day))}
                </text>
              ) : null,
            )}
            {series.map((s) => (
              <g key={s.key}>
                <polyline fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={rows.map((r, i) => `${x(i)},${y(Number(r[s.key] ?? 0))}`).join(' ')} />
                {rows.length <= 31 && rows.map((r, i) => <circle key={i} cx={x(i)} cy={y(Number(r[s.key] ?? 0))} r={hover === i ? 4 : 2.5} fill={s.color} />)}
              </g>
            ))}
            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} stroke="#c8c5cb" strokeDasharray="3 3" />}
          </g>
        </svg>
      )}
      {hover !== null && rows[hover] && (
        <Tip x={pad.l + x(hover)} y={pad.t + y(Number(rows[hover]![series[0]!.key] ?? 0))} w={width}>
          <p className="font-medium">{dayLabel(String(rows[hover]!.day))}</p>
          {series.map((s) => (
            <p key={s.key} className="flex justify-between gap-2">
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="tabular">{(s.format ?? String)(Number(rows[hover]![s.key] ?? 0))}</span>
            </p>
          ))}
        </Tip>
      )}
      {series.length > 1 && (
        <div className="absolute top-0 right-0 flex gap-3 text-[11px] text-ink-2">
          {series.map((s) => (
            <span key={s.key} className="flex items-center gap-1">
              <span className="size-2 rounded-full" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function SalesLine({ rows }: { rows: { day: string; salesCents: number; orders: number }[] }) {
  const series = useMemo<Series[]>(() => [{ key: 'salesCents', label: 'Sales', color: '#000', format: money }], []);
  return <LineChart rows={rows as unknown as Record<string, unknown>[]} series={series} yFormat={shortMoney} />;
}

export function DayLines({ rows, series }: { rows: Record<string, unknown>[]; series: { key: string; label: string; color: string }[] }) {
  return <LineChart rows={rows} series={series} yFormat={(v) => String(v)} />;
}

export function ValueBars({ rows, x, y, money: isMoney = true }: { rows: Record<string, unknown>[]; x: string; y: string; money?: boolean }) {
  const data = rows.slice(0, 12);
  const max = Math.max(1, ...data.map((r) => Number(r[y] ?? 0)));
  const fmt = isMoney ? money : (v: number) => v.toLocaleString('en-US');
  return (
    <ul className="flex h-full flex-col justify-around gap-1" aria-label="Bar chart">
      {data.map((r, i) => {
        const v = Number(r[y] ?? 0);
        return (
          <li key={i} className="grid grid-cols-[minmax(80px,30%)_1fr_auto] items-center gap-3 text-[12px]" title={`${String(r[x])}: ${fmt(v)}`}>
            <span className="truncate text-ink-2">{String(r[x])}</span>
            <span className="h-3.5 overflow-hidden rounded-r-xs bg-muted">
              <span className="block h-full rounded-r-xs bg-ink transition-[width] duration-300" style={{ width: `${Math.max(1, (v / max) * 100)}%` }} />
            </span>
            <span className="w-20 text-right tabular">{fmt(v)}</span>
          </li>
        );
      })}
    </ul>
  );
}
