import { useEffect, useState } from 'react';
import { useConfig } from '../../data/queries.ts';
import { cx } from '../../lib/format.ts';
import '../../styles/routes/list.css';

export interface FilterState {
  sizes: string[];
  colours: string[];
  min: string;
  max: string;
  sale: boolean;
  stock: boolean;
}

/** Size, colour, price, in-stock and sale filters (styles/pages.css .fl); every change goes into the address. */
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
    <div className="fl">
      {labels.length > 0 && (
        <div className="fl-g" role="group" aria-label="Size">
          <p className="label">Size</p>
          <div className="fl-sizes">
            {labels.map((s) => {
              const ids = sizes.filter((x) => x.label === s.label).map((x) => String(x.id));
              const on = ids.some((id) => state.sizes.includes(id));
              return (
                <button
                  key={s.label}
                  type="button"
                  className="size"
                  aria-pressed={on}
                  aria-checked={on}
                  onClick={() => onChange({ sizes: on ? state.sizes.filter((x) => !ids.includes(x)).join(',') : [...state.sizes, ...ids].join(',') })}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {(cfg.data?.colours.length ?? 0) > 0 && (
        <div className="fl-g" role="group" aria-label="Colour">
          <p className="label">Colour</p>
          <div className="fl-cols">
            {cfg.data!.colours.map((c) => {
              const on = state.colours.includes(c.name);
              return (
                <button key={c.name} type="button" className={cx('fl-col', on && 'on')} aria-pressed={on} onClick={() => onChange({ colours: toggle(state.colours, c.name) })}>
                  <i style={{ background: c.hex }} />
                  {c.name}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="fl-g" role="group" aria-label="Price">
        <p className="label">Price</p>
        <div className="fl-price">
          <label>
            <span className="sr">Lowest price</span>
            <span aria-hidden>$</span>
            <input className="input" inputMode="decimal" placeholder="Min" value={min} onChange={(e) => setMin(e.target.value)} />
          </label>
          <span aria-hidden>–</span>
          <label>
            <span className="sr">Highest price</span>
            <span aria-hidden>$</span>
            <input className="input" inputMode="decimal" placeholder="Max" value={max} onChange={(e) => setMax(e.target.value)} />
          </label>
        </div>
      </div>
      <div className="fl-g">
        <label className="fl-sw">
          <input type="checkbox" checked={state.stock} onChange={(e) => onChange({ stock: e.target.checked ? '1' : '' })} />
          <span className="fl-sw-t" />
          <span>In stock only</span>
        </label>
        {!isSale && (
          <label className="fl-sw">
            <input type="checkbox" checked={state.sale} onChange={(e) => onChange({ sale: e.target.checked ? '1' : '' })} />
            <span className="fl-sw-t" />
            <span>On sale only</span>
          </label>
        )}
      </div>
    </div>
  );
}
