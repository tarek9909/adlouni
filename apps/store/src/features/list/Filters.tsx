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

/** What the current list offers, from the API (`facets` of /products); null while it is not known. */
export type Facets = { sizes: number[]; colours: string[] } | null | undefined;

/**
 * Whether an option stays in the panel: it is offered by the current list, or it is already chosen
 * (a chosen option never vanishes, so it can always be switched off). Everything stays when the
 * list's options are not known (older server, or still loading).
 */
export const offered = (facets: Facets, chosen: boolean, present: boolean) => !facets || chosen || present;

/** Size, colour, price, in-stock and sale filters (styles/pages.css .fl); every change goes into the address. */
export function Filters({
  state,
  isSale,
  onChange,
  price,
  facets,
}: {
  state: FilterState;
  isSale: boolean;
  onChange: (p: Record<string, string>) => void;
  /** the price boxes' draft, kept by the page so its buttons can apply or drop it */
  price: { draft: { min: string; max: string }; type: (k: 'min' | 'max', v: string) => void };
  facets?: Facets;
}) {
  const cfg = useConfig();
  const { draft, type } = price;

  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]).join(',');
  const sizes = cfg.data?.sizes ?? [];
  // one button per label, even if several size sets share it (e.g. "M")
  const labels = [...new Map(sizes.map((s) => [s.label, s])).values()].filter((s) => {
    const ids = sizes.filter((x) => x.label === s.label).map((x) => x.id);
    return offered(facets, ids.some((id) => state.sizes.includes(String(id))), ids.some((id) => facets?.sizes.includes(id)));
  });
  const colours = (cfg.data?.colours ?? []).filter((c) => offered(facets, state.colours.includes(c.name), !!facets?.colours.includes(c.name)));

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
                  onClick={() => onChange({ sizes: on ? state.sizes.filter((x) => !ids.includes(x)).join(',') : [...state.sizes, ...ids].join(',') })}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {colours.length > 0 && (
        <div className="fl-g" role="group" aria-label="Colour">
          <p className="label">Colour</p>
          <div className="fl-cols">
            {colours.map((c) => {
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
            <input className="input" inputMode="decimal" placeholder="Min" value={draft.min} onChange={(e) => type('min', e.target.value)} />
          </label>
          <span aria-hidden>–</span>
          <label>
            <span className="sr">Highest price</span>
            <span aria-hidden>$</span>
            <input className="input" inputMode="decimal" placeholder="Max" value={draft.max} onChange={(e) => type('max', e.target.value)} />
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
