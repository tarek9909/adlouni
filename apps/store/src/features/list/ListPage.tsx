import { useMemo, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router';
import { errorText } from '../../data/api.ts';
import { listFiltersFromUrl, useConfig, useProductList } from '../../data/queries.ts';
import { cx, money } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { Button, ButtonLink, Crumbs, ErrorBox, Icon, Img, Lines, Photo } from '../../ui/kit.tsx';
import { Layer, DrawerFrame } from '../../ui/Layer.tsx';
import { ProductGrid } from '../../ui/ProductCard.tsx';
import { Filters, type FilterState } from './Filters.tsx';

const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
];
const GRID_KEY = 'adl:grid';

type Key = 'sizes' | 'colours' | 'min' | 'max' | 'sale' | 'stock' | 'sort';

export default function ListPage() {
  const { slug } = useParams();
  const { pathname } = useLocation();
  const cfg = useConfig();
  const [params, setParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [grid, setGrid] = useState<number>(() => {
    try {
      return Number(sessionStorage.getItem(GRID_KEY)) || 0;
    } catch {
      return 0;
    }
  });
  const isSale = pathname === '/sale';
  const cats = cfg.data?.categories ?? [];
  const category = slug ? cats.find((c) => c.slug === slug) : undefined;

  const state: FilterState = {
    sizes: (params.get('sizes') ?? '').split(',').filter(Boolean),
    colours: (params.get('colours') ?? '').split(',').filter(Boolean),
    min: params.get('min') ?? '',
    max: params.get('max') ?? '',
    sale: isSale || params.get('sale') === '1',
    stock: params.get('stock') === '1',
  };
  const sort = params.get('sort') ?? 'newest';
  const set = (patch: Partial<Record<Key, string>>) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (!v || (k === 'sort' && v === 'newest')) n.delete(k);
          else n.set(k, v);
        }
        return n;
      },
      { replace: true, preventScrollReset: true },
    );
  const clearAll = () => set({ sizes: '', colours: '', min: '', max: '', sale: '', stock: '' });

  const toCents = (s: string) => (s && Number(s) >= 0 ? Math.round(Number(s) * 100) : undefined);
  const list = useProductList(listFiltersFromUrl(pathname, params));

  const title = isSale ? 'Sale & deals' : (category?.name ?? (slug ? slug.replace(/-/g, ' ') : 'Shop'));
  useSeo(title, isSale ? 'Everything on sale, with cash on delivery.' : `Shop ${title.toLowerCase()} with cash on delivery.`);

  const chips = useMemo(() => {
    const c: { label: string; clear: () => void }[] = [];
    const sizes = cfg.data?.sizes ?? [];
    const seen = new Set<string>();
    for (const id of state.sizes) {
      const label = sizes.find((s) => String(s.id) === id)?.label ?? id;
      if (seen.has(label)) continue;
      seen.add(label);
      const ids = sizes.filter((s) => s.label === label).map((s) => String(s.id));
      c.push({ label: `Size ${label}`, clear: () => set({ sizes: state.sizes.filter((x) => !ids.includes(x) && x !== id).join(',') }) });
    }
    for (const name of state.colours) c.push({ label: name, clear: () => set({ colours: state.colours.filter((x) => x !== name).join(',') }) });
    if (state.min || state.max) c.push({ label: `${state.min ? money(toCents(state.min)!) : '$0'} – ${state.max ? money(toCents(state.max)!) : 'any'}`, clear: () => set({ min: '', max: '' }) });
    if (state.stock) c.push({ label: 'In stock', clear: () => set({ stock: '' }) });
    if (!isSale && state.sale) c.push({ label: 'On sale', clear: () => set({ sale: '' }) });
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, cfg.data, isSale]);
  const activeCount = chips.length;

  const subcats = category ? cats.filter((c) => c.parent_id === category.id) : [];
  const top = cats.filter((c) => !c.parent_id);
  const items = list.items;
  const trio = (items ?? []).filter((p) => p.image).slice(0, 3);
  const blurb = isSale ? 'Selected pieces at a special price.' : (category?.blurb ?? null);
  const pickGrid = (n: number) => {
    setGrid(n);
    try {
      sessionStorage.setItem(GRID_KEY, String(n));
    } catch {
      /* private mode */
    }
  };

  return (
    <div className="list">
      <section className="lhead">
        <div className={cx('wrap lhead-in', !category?.image && trio.length < 3 && 'lhead-solo')}>
          <div className="lhead-t">
            <Crumbs items={[{ label: title }]} />
            <h1 className="d1" data-rv="lines" style={{ textTransform: category || isSale ? undefined : 'capitalize' }}>
              <Lines
                lines={[
                  <>
                    {isSale ? (
                      <>
                        Sale <em>&amp; deals</em>
                      </>
                    ) : (
                      <em>{title}</em>
                    )}
                    {items && items.length > 0 && !list.hasNextPage && !activeCount && <sup className="sup num">{items.length}</sup>}
                  </>,
                ]}
              />
            </h1>
            {blurb && (
              <p className="lead" data-rv="" style={{ '--d': '150ms' } as React.CSSProperties}>
                {blurb}
              </p>
            )}
            {subcats.length > 0 && (
              <div className="lsubs">
                {subcats.map((s) => (
                  <Link key={s.id} className="chip" to={`/c/${s.slug}`}>
                    {s.name}
                  </Link>
                ))}
              </div>
            )}
          </div>
          {category?.image ? (
            <Photo img={category.image} alt="" sizes="(min-width: 860px) 45vw, 100vw" ratio="" rv="mask" className="lhead-m" priority />
          ) : trio.length === 3 ? (
            <div className="lhead-m lhead-trio" data-rv="fade">
              {trio.map((p) => (
                <div key={p.id} className="ph ph-tile">
                  <Img img={p.image!} alt="" sizes="15vw" className="pack" />
                </div>
              ))}
            </div>
          ) : null}
        </div>
        {/* drawn once the categories are known: drawn early with only the Sale chip, the browser's
            scroll snap kept that chip in view and scrolled the full row to its end */}
        {top.length > 0 && <div className="rail lcats" role="group" aria-label="Categories">
          {top.map((k) => (
            <Link key={k.id} className={cx('lcat', k.slug === slug && 'on')} to={`/c/${k.slug}`} aria-current={k.slug === slug ? 'page' : undefined}>
              <span className="ph">{k.image && <Img img={k.image} alt="" sizes="44px" />}</span>
              <span>{k.name}</span>
            </Link>
          ))}
          <Link className={cx('lcat', isSale && 'on')} to="/sale" aria-current={isSale ? 'page' : undefined}>
            <span className="ph lcat-s">%</span>
            <span>Sale &amp; deals</span>
          </Link>
        </div>}
      </section>

      <div className="ltool">
        <div className="wrap ltool-in">
          <button type="button" className="chip" onClick={() => setFiltersOpen(true)}>
            <Icon name="filter" />
            Filters{activeCount ? ` (${activeCount})` : ''}
          </button>
          <div className="lchips">
            {chips.map((c) => (
              <button key={c.label} type="button" className="chip is-on" onClick={c.clear} aria-label={`Remove filter ${c.label}`}>
                {c.label}
                <Icon name="close" />
              </button>
            ))}
            {chips.length > 0 && (
              <button type="button" className="lclear ul" onClick={clearAll}>
                Clear all
              </button>
            )}
          </div>
          <span className="lcount muted num" aria-live="polite">
            {items ? `${items.length}${list.hasNextPage ? '+' : ''} ${items.length === 1 && !list.hasNextPage ? 'piece' : 'pieces'}` : ' '}
          </span>
          <div className="lview" role="group" aria-label="Photos per row">
            {[2, 3, 4].map((n) => (
              <button key={n} type="button" className="icon-btn" aria-label={`${n} per row`} aria-pressed={(grid || 4) === n} onClick={() => pickGrid(n)}>
                <Icon name={`g${n}` as 'g2'} />
              </button>
            ))}
          </div>
          <label className="lsort">
            <span className="sr">Sort by</span>
            <select className="select" value={sort} onChange={(e) => set({ sort: e.target.value })}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="wrap lbody" style={{ opacity: list.isPlaceholderData ? 0.5 : 1, transition: 'opacity 0.2s' }}>
        {list.error && !items ? (
          <ErrorBox message={errorText(list.error)} onRetry={() => list.refetch()} />
        ) : items && items.length === 0 ? (
          <div className="empty">
            <p className="d3">{isSale && !activeCount ? <>No deals <em>right now</em></> : <>Nothing matches <em>yet</em></>}</p>
            <p className="muted">{activeCount ? 'Try removing a filter.' : isSale ? 'New deals are added often. Check back soon.' : 'New pieces are on their way.'}</p>
            {activeCount ? (
              <Button variant="outline" onClick={clearAll}>
                Clear filters
              </Button>
            ) : (
              <ButtonLink to="/" variant="outline">
                Back to the shop
              </ButtonLink>
            )}
          </div>
        ) : (
          <>
            <ProductGrid items={items} loading={list.isLoading} count={8} priorityFirst={2} cols={grid || undefined} />
            {list.hasNextPage && (
              <div className="lmore">
                <p className="muted num">Showing {items?.length ?? 0}</p>
                <Button variant="outline" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                  Load more
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      <Layer open={filtersOpen} onClose={() => setFiltersOpen(false)} side="left" label="Filters">
        <DrawerFrame
          title="Filters"
          onClose={() => setFiltersOpen(false)}
          closeLabel="Close filters"
          footer={
            <div className="fl-foot" style={{ display: 'flex', gap: 10 }}>
              <Button variant="outline" onClick={clearAll}>
                Clear
              </Button>
              <Button onClick={() => setFiltersOpen(false)}>
                Show {items ? `${items.length}${list.hasNextPage ? '+' : ''}` : ''} pieces
              </Button>
            </div>
          }
        >
          <Filters state={state} isSale={isSale} onChange={set} />
        </DrawerFrame>
      </Layer>
    </div>
  );
}
