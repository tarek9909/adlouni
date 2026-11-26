import { useMemo } from 'react';
import { useUrlState } from '../../lib/hooks.ts';
import { addDays, dayLabel, localDay } from '../../lib/format.ts';
import { Select } from '../../ui/fields.tsx';

const PRESETS = [
  { value: 'today', label: 'Today', days: 1 },
  { value: '7d', label: 'Last 7 days', days: 7 },
  { value: '30d', label: 'Last 30 days', days: 30 },
  { value: '90d', label: 'Last 90 days', days: 90 },
  { value: 'month', label: 'This month', days: 0 },
  { value: 'custom', label: 'Custom…', days: 0 },
] as const;

export interface Range {
  value: { from: string; to: string };
  preset: string;
  label: string;
  set: (p: { range?: string; from?: string; to?: string }) => void;
}

/** Date range in the URL (?range=7d or ?range=custom&from&to), in store-local days, `to` inclusive. */
export function useRange(defaultPreset = '7d'): Range {
  const [s, set] = useUrlState({ range: defaultPreset, from: '', to: '' });
  return useMemo(() => {
    const today = localDay();
    let from = today;
    let to = today;
    const p = PRESETS.find((x) => x.value === s.range) ?? PRESETS[1];
    if (p.value === 'custom' && /^\d{4}-\d{2}-\d{2}$/.test(s.from) && /^\d{4}-\d{2}-\d{2}$/.test(s.to)) {
      from = s.from <= s.to ? s.from : s.to;
      to = s.from <= s.to ? s.to : s.from;
    } else if (p.value === 'month') from = `${today.slice(0, 8)}01`;
    else if (p.days) from = addDays(today, -(p.days - 1));
    else from = addDays(today, -6);
    const label = from === to ? dayLabel(from) : `${dayLabel(from)} – ${dayLabel(to)}`;
    return { value: { from, to }, preset: p.value === 'custom' && !s.from ? '7d' : p.value, label, set };
  }, [s.range, s.from, s.to, set]);
}

export function RangePicker({ range }: { range: Range }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        aria-label="Date range"
        className="h-9 w-40"
        value={range.preset}
        onChange={(e) => {
          const v = e.target.value;
          if (v === 'custom') range.set({ range: 'custom', from: range.value.from, to: range.value.to });
          else range.set({ range: v, from: '', to: '' });
        }}
      >
        {PRESETS.map((p) => (
          <option key={p.value} value={p.value}>
            {p.label}
          </option>
        ))}
      </Select>
      {range.preset === 'custom' && (
        <>
          <input type="date" aria-label="From" className="h-9 rounded-sm border border-line-strong bg-card px-2 text-sm" value={range.value.from} max={range.value.to} onChange={(e) => e.target.value && range.set({ range: 'custom', from: e.target.value, to: range.value.to })} />
          <span className="text-ink-3">to</span>
          <input type="date" aria-label="To" className="h-9 rounded-sm border border-line-strong bg-card px-2 text-sm" value={range.value.to} min={range.value.from} max={localDay()} onChange={(e) => e.target.value && range.set({ range: 'custom', from: range.value.from, to: e.target.value })} />
        </>
      )}
    </div>
  );
}
