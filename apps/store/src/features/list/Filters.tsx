import { useEffect, useState } from 'react';
import { useConfig } from '../../data/queries.ts';
import { cx } from '../../lib/format.ts';
import { Icon } from '../../ui/kit.tsx';

export interface FilterState {
  sizes: string[];
  colours: string[];
  min: string;
  max: string;
  sale: boolean;
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="border-b border-line pb-6 last:border-0">
      <legend className="mb-4 text-[12px] font-semibold tracking-widest uppercase">{title}</legend>
      {children}
    </fieldset>
  );
}

/** Size, colour, price and sale filters; every change goes straight into the address bar. */
export function Filters({ state, isSale, onChange }: { state: FilterState; isSale: boolean; onChange: (p: Record<string, string>) => void }) {
  const cfg = useConfig();
  const [min, setMin] = useState(state.min);
  const [max, setMax] = useState(state.max);
  useEffect(() => {
    setMin(state.min);
    setMax(state.max);
  }, [state.min, state.max]);
  // price applies 500 ms after typing stops
  useEffect(() => {
    if (min === state.min && max === state.max) return;
    const t = setTimeout(() => onChange({ min: min.replace(/[^\d.]/g, ''), max: max.replace(/[^\d.]/g, '') }), 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [min, max]);

  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]).join(',');
  const sizes = cfg.data?.sizes ?? [];
  // one button per label, even if several size sets share it (e.g. "M")
  const labels = [...new Map(sizes.map((s) => [s.label, s])).values()];

  return (
    <div className="flex flex-col gap-6">
      {!isSale && (
        <label className="flex cursor-pointer items-center justify-between gap-3">
          <span className="text-[15px] font-medium">On sale only</span>
          <input type="checkbox" className="peer sr-only" checked={state.sale} onChange={(e) => onChange({ sale: e.target.checked ? '1' : '' })} />
          <span className="relative h-6 w-11 rounded-full bg-soft-2 transition-colors peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ink after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" aria-hidden />
        </label>
      )}
      {labels.length > 0 && (
        <Group title="Size">
          <div className="grid grid-cols-4 gap-2">
            {labels.map((s) => {
              const ids = sizes.filter((x) => x.label === s.label).map((x) => String(x.id));
              const on = ids.some((id) => state.sizes.includes(id));
              return (
                <button
                  key={s.label}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onChange({ sizes: on ? state.sizes.filter((x) => !ids.includes(x)).join(',') : [...state.sizes, ...ids].join(',') })}
                  className={cx('h-11 rounded-[2px] border text-sm transition-colors', on ? 'border-ink bg-ink text-cream' : 'border-line hover:border-ink')}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </Group>
      )}
      {(cfg.data?.colours.length ?? 0) > 0 && (
        <Group title="Colour">
          <div className="flex flex-col gap-1">
            {cfg.data!.colours.map((c) => {
              const on = state.colours.includes(c.name);
              return (
                <button key={c.name} type="button" aria-pressed={on} onClick={() => onChange({ colours: toggle(state.colours, c.name) })} className="flex h-10 items-center gap-3 rounded-[2px] px-1 text-left text-[15px] hover:bg-soft">
                  <span className={cx('flex size-6 items-center justify-center rounded-full border', on ? 'border-ink ring-2 ring-ink ring-offset-2' : 'border-black/15')} style={{ background: c.hex }}>
                    {on && <Icon name="check" className="size-3.5 text-white mix-blend-difference" />}
                  </span>
                  {c.name}
                </button>
              );
            })}
          </div>
        </Group>
      )}
      <Group title="Price">
        <div className="flex items-center gap-2">
          <label className="relative flex-1">
            <span className="sr-only">Minimum price</span>
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3">$</span>
            <input inputMode="decimal" placeholder="Min" value={min} onChange={(e) => setMin(e.target.value)} className="h-11 w-full rounded-[2px] border border-line pl-7 outline-none focus:border-ink" />
          </label>
          <span className="text-ink-3">–</span>
          <label className="relative flex-1">
            <span className="sr-only">Maximum price</span>
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3">$</span>
            <input inputMode="decimal" placeholder="Max" value={max} onChange={(e) => setMax(e.target.value)} className="h-11 w-full rounded-[2px] border border-line pl-7 outline-none focus:border-ink" />
          </label>
        </div>
      </Group>
    </div>
  );
}
