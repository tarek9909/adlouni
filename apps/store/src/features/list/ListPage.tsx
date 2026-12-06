import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router';
import { errorText } from '../../data/api.ts';
import { listFiltersFromUrl, useConfig, useProductList } from '../../data/queries.ts';
import { cx, money } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { Button, ButtonLink, Container, ErrorBox, Icon } from '../../ui/kit.tsx';
import { Dropdown } from '../../ui/Dropdown.tsx';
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
  const list = useProductList(listFiltersFromUrl(pathname, params));

  const title = isSale ? 'Sale & deals' : category?.name ?? (slug ? slug.replace(/-/g, ' ') : 'Shop');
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

      {/* sticky under the header on phones only; on laptops it sits in the flow, so top and blur are reset (a relative box keeps top-16 as a 64 px shift over the grid) */}
      <div className="sticky top-16 z-20 mt-6 flex items-center justify-between gap-3 border-y border-line bg-paper/95 py-3 backdrop-blur lg:relative lg:top-auto lg:border-t-0 lg:bg-transparent lg:backdrop-blur-none">
        <button type="button" className="inline-flex h-10 items-center gap-2 text-[13px] font-medium tracking-wider uppercase lg:hidden" onClick={() => setFiltersOpen(true)}>
          <Icon name="filter" className="size-[18px]" /> Filters{activeCount ? ` (${activeCount})` : ''}
        </button>
        <p className="hidden text-[13px] text-ink-2 lg:block">{list.items ? `${list.items.length}${list.hasNextPage ? '+' : ''} products` : ' '}</p>
        <div className="flex items-center gap-2 text-[13px]">
          <span className="hidden text-ink-2 sm:inline" aria-hidden>
            Sort
          </span>
          <Dropdown aria-label="Sort by" value={sort} onChange={(v) => set({ sort: v })} options={SORTS} align="end" className="h-10 border-line pl-3 pr-3 text-[13px]" />
        </div>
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
              <p className="font-display text-2xl">{isSale && !activeCount ? 'No deals right now' : 'Nothing matches yet'}</p>
              <p className="max-w-sm text-ink-2">{activeCount ? 'Try removing a filter.' : isSale ? 'New deals are added often. Check back soon.' : 'New pieces are on their way.'}</p>
              {activeCount ? (
                <Button variant="outline" onClick={() => set({ sizes: '', colours: '', min: '', max: '', sale: '' })}>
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
