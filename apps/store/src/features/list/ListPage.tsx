import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router';
import { errorText } from '../../data/api.ts';
import { useConfig, useProductList } from '../../data/queries.ts';
import { cx, money } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { Button, ButtonLink, Container, ErrorBox, Icon } from '../../ui/kit.tsx';
import { ProductGrid } from '../../ui/ProductCard.tsx';
import { Filters, type FilterState } from './Filters.tsx';

const Drawer = lazy(() => import('../../ui/Drawer.tsx').then((m) => ({ default: m.Drawer })));

const SORTS = [
  { value: 'newest', label: 'Newest' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
];

export default function ListPage() {
  const { slug } = useParams();
  const { pathname } = useLocation();
  const cfg = useConfig();
  const [params, setParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const isSale = pathname === '/sale';
  const category = slug ? cfg.data?.categories.find((c) => c.slug === slug) : undefined;

  const state: FilterState = {
    sizes: (params.get('sizes') ?? '').split(',').filter(Boolean),
    colours: (params.get('colours') ?? '').split(',').filter(Boolean),
    min: params.get('min') ?? '',
    max: params.get('max') ?? '',
    sale: isSale || params.get('sale') === '1',
  };
  const sort = params.get('sort') ?? 'newest';
  const set = (patch: Partial<Record<'sizes' | 'colours' | 'min' | 'max' | 'sale' | 'sort', string>>) =>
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

  const toCents = (s: string) => (s && Number(s) >= 0 ? Math.round(Number(s) * 100) : undefined);
  const list = useProductList({
    category: slug,
    sale: state.sale,
    sizes: state.sizes.join(',') || undefined,
    colours: state.colours.join(',') || undefined,
    minPrice: toCents(state.min),
    maxPrice: toCents(state.max),
    sort,
  });

  const title = isSale ? 'Sale' : category?.name ?? (slug ? slug.replace(/-/g, ' ') : 'New in');
  useSeo(title, isSale ? 'Everything on sale, with cash on delivery.' : `Shop ${title.toLowerCase()} with cash on delivery.`);

  const chips = useMemo(() => {
    const c: { label: string; clear: () => void }[] = [];
    const sizes = cfg.data?.sizes ?? [];
    for (const id of state.sizes) c.push({ label: `Size ${sizes.find((s) => String(s.id) === id)?.label ?? id}`, clear: () => set({ sizes: state.sizes.filter((x) => x !== id).join(',') }) });
    for (const name of state.colours) c.push({ label: name, clear: () => set({ colours: state.colours.filter((x) => x !== name).join(',') }) });
    if (state.min || state.max) c.push({ label: `${state.min ? money(toCents(state.min)!) : '$0'} – ${state.max ? money(toCents(state.max)!) : 'any'}`, clear: () => set({ min: '', max: '' }) });
    if (!isSale && state.sale) c.push({ label: 'On sale', clear: () => set({ sale: '' }) });
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, cfg.data, isSale]);
  const activeCount = chips.length;

  const subcats = category ? (cfg.data?.categories ?? []).filter((c) => c.parent_id === category.id) : [];
  const filters = <Filters state={state} isSale={isSale} onChange={set} />;

  return (
    <Container className="pt-8 sm:pt-12">
      <nav aria-label="Breadcrumb" className="mb-3 text-[13px] text-ink-3">
        <Link to="/" className="hover:text-ink">
          Home
        </Link>{' '}
        / <span className="text-ink-2 capitalize">{title}</span>
      </nav>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className={cx('font-display text-3xl font-medium tracking-tight capitalize sm:text-5xl', isSale && 'text-accent')}>{title}</h1>
      </div>
      {subcats.length > 0 && (
        <div className="no-scrollbar -mx-4 mt-5 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          {subcats.map((s) => (
            <Link key={s.id} to={`/c/${s.slug}`} className="h-10 shrink-0 rounded-full border border-line px-4 text-sm leading-10 hover:border-ink">
              {s.name}
            </Link>
          ))}
        </div>
      )}

      <div className="sticky top-16 z-20 mt-6 flex items-center justify-between gap-3 border-y border-line bg-paper/95 py-3 backdrop-blur lg:static lg:border-t-0 lg:bg-transparent">
        <button type="button" className="inline-flex h-10 items-center gap-2 text-[13px] font-medium tracking-wider uppercase lg:hidden" onClick={() => setFiltersOpen(true)}>
          <Icon name="filter" className="size-[18px]" /> Filters{activeCount ? ` (${activeCount})` : ''}
        </button>
        <p className="hidden text-[13px] text-ink-2 lg:block">{list.items ? `${list.items.length}${list.hasNextPage ? '+' : ''} products` : ' '}</p>
        <label className="flex items-center gap-2 text-[13px]">
          <span className="hidden text-ink-2 sm:inline">Sort</span>
          <select
            value={sort}
            onChange={(e) => set({ sort: e.target.value })}
            className="h-10 cursor-pointer appearance-none rounded-[2px] border border-line bg-paper bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2212%22 height=%2212%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%23111%22 stroke-width=%222.5%22><path d=%22m6 9 6 6 6-6%22/></svg>')] bg-[length:12px] bg-[right_12px_center] bg-no-repeat pr-9 pl-3 text-[13px]"
            aria-label="Sort by"
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {chips.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {chips.map((c) => (
            <button key={c.label} type="button" onClick={c.clear} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-soft pr-2.5 pl-3.5 text-[13px] hover:bg-soft-2" aria-label={`Remove filter ${c.label}`}>
              {c.label} <Icon name="close" className="size-3.5" />
            </button>
          ))}
          <button type="button" onClick={() => set({ sizes: '', colours: '', min: '', max: '', sale: '' })} className="h-9 px-2 text-[13px] underline underline-offset-4">
            Clear all
          </button>
        </div>
      )}

      <div className="mt-6 grid gap-10 lg:grid-cols-[240px_1fr]">
        <aside className="hidden lg:block" aria-label="Filters">
          <div className="sticky top-28">{filters}</div>
        </aside>
        <div className={cx('min-w-0 transition-opacity', list.isPlaceholderData && 'opacity-50')}>
          {list.error && !list.items ? (
            <ErrorBox message={errorText(list.error)} onRetry={() => list.refetch()} />
          ) : list.items && list.items.length === 0 ? (
            <div className="flex flex-col items-center gap-4 py-20 text-center">
              <p className="font-display text-2xl">Nothing matches yet</p>
              <p className="max-w-sm text-ink-2">{activeCount ? 'Try removing a filter.' : isSale ? 'There is no sale running right now.' : 'New pieces are on their way.'}</p>
              {activeCount ? (
                <Button variant="outline" onClick={() => set({ sizes: '', colours: '', min: '', max: '', sale: '' })}>
                  Clear filters
                </Button>
              ) : (
                <ButtonLink to="/shop" variant="outline">
                  Shop new in
                </ButtonLink>
              )}
            </div>
          ) : (
            <>
              <ProductGrid items={list.items} loading={list.isLoading} count={12} priorityFirst={2} />
              {list.hasNextPage && (
                <div className="mt-12 flex justify-center">
                  <Button variant="outline" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                    Load more
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {filtersOpen && (
        <Suspense fallback={null}>
          <Drawer
            open={filtersOpen}
            onClose={() => setFiltersOpen(false)}
            side="left"
            title="Filters"
            width="w-[min(380px,92vw)]"
            footer={
              <div className="flex gap-3">
                <Button variant="outline" className="flex-1" onClick={() => set({ sizes: '', colours: '', min: '', max: '', sale: '' })}>
                  Clear
                </Button>
                <Button className="flex-1" onClick={() => setFiltersOpen(false)}>
                  Show results
                </Button>
              </div>
            }
          >
            <div className="p-5">{filters}</div>
          </Drawer>
        </Suspense>
      )}
    </Container>
  );
}
