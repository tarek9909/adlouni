import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { Link } from 'react-router';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useCursorList } from '../../data/lists.ts';
import { useStaff, can } from '../../auth/session.ts';
import { Thumb } from '../../domain/ProductPicker.tsx';
import { cx } from '../../lib/format.ts';
import { useUrlState } from '../../lib/hooks.ts';
import { Badge, Card, EmptyState, ErrorState, PageHeader, PageSkeleton, Skeleton, TabBar } from '../../ui/layout.tsx';
import { SearchInput } from '../../ui/fields.tsx';
import { StockSection } from './StockSection.tsx';
import { STATUS_LABEL, STATUS_TONE, type ProductDetail, type ProductRow } from './types.ts';

type Level = 'out' | 'low' | 'ok';
const levelOf = (n: number, low: number): Level => (n <= 0 ? 'out' : n <= low ? 'low' : 'ok');
const LEVEL_TEXT: Record<Level, string> = { out: 'text-danger', low: 'text-warn', ok: 'text-ink' };
const LEVEL_DOT: Record<Level, string> = { out: 'bg-danger', low: 'bg-warn', ok: 'bg-ok' };

/** Inventory overview: a product list on the left, the selected product's size-by-colour stock grid on the right. */
export default function StockPage() {
  const me = useStaff();
  const canEdit = can(me, 'products', 'edit');
  const lowStockThreshold = me.store?.lowStockThreshold ?? 3;
  const [filters, setFilters] = useUrlState({ q: '', view: 'all', p: '' });
  const query = useMemo(() => ({ q: filters.q || undefined, lowStock: filters.view === 'low' ? 'true' : undefined, limit: 50 }), [filters.q, filters.view]);
  const list = useCursorList<ProductRow>(qk.products.list({ stock: query }), '/products', query, { staleTime: 30_000 });
  const rows = useMemo(() => list.rows ?? [], [list.rows]);
  const selectedId = filters.p ? Number(filters.p) : null;

  // keep a valid selection: fall back to the first product in the list
  useEffect(() => {
    if (!rows.length || rows.some((p) => p.id === selectedId)) return;
    setFilters({ p: String(rows[0]!.id) });
  }, [rows, selectedId, setFilters]);

  const selected = rows.find((p) => p.id === selectedId) ?? null;
  const detail = useQuery({
    queryKey: qk.products.detail(selected?.id ?? 0),
    queryFn: ({ signal }) => api.getWithEtag<ProductDetail>(`/products/${selected!.id}`, { signal }),
    enabled: selected !== null,
    staleTime: 15_000,
  });
  const product = detail.data?.data;

  return (
    <div className="pb-10">
      <PageHeader title="Stock" description="See inventory by product and update quantities for each size." />
      <TabBar
        value={filters.view}
        onChange={(view) => setFilters({ view, p: '' })}
        tabs={[
          { value: 'all', label: 'All products' },
          { value: 'low', label: 'Running low' },
        ]}
      />

      <div className="grid items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <section className="flex flex-col overflow-hidden rounded-md border border-line bg-card max-h-[55dvh] lg:sticky lg:top-20 lg:max-h-[calc(100dvh-7rem)]">
          <div className="border-b border-line p-3">
            <SearchInput value={filters.q} onChange={(q) => setFilters({ q, p: '' })} placeholder="Search products" />
            <p className="mt-2 px-0.5 text-[12px] text-ink-3">
              {filters.view === 'low' ? `Products with a size at ${lowStockThreshold} or fewer` : 'Newest first'}
              {rows.length > 0 && ` · ${rows.length}${list.hasMore ? '+' : ''}`}
            </p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.error ? (
              <div className="p-3"><ErrorState error={list.error} onRetry={() => list.refetch()} /></div>
            ) : !rows.length && list.loading ? (
              <div className="flex flex-col gap-2 p-3">
                {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-14" />)}
              </div>
            ) : !rows.length ? (
              <EmptyState
                title={filters.q ? 'No products match' : filters.view === 'low' ? 'Nothing is running low' : 'No products yet'}
                description={filters.q ? 'Try another search.' : filters.view === 'low' ? `Every size has more than ${lowStockThreshold} available.` : 'Create a product to start tracking its stock.'}
              />
            ) : (
              <ul>
                {rows.map((p) => {
                  const level = levelOf(p.stock_available, lowStockThreshold);
                  const active = p.id === selectedId;
                  return (
                    <li key={p.id} className="border-b border-line last:border-b-0">
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => setFilters({ p: String(p.id) })}
                        className={cx(
                          'flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors',
                          active ? 'bg-muted shadow-[inset_3px_0_0_var(--color-ink)]' : 'hover:bg-surface',
                        )}
                      >
                        <Thumb src={p.cover} alt="" className="size-11" />
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 text-[13px] leading-snug font-medium">{p.title}</span>
                          <span className="mt-0.5 block truncate text-[12px] text-ink-3">
                            {p.category}
                            {p.status !== 'published' && ` · ${STATUS_LABEL[p.status]}`}
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end">
                          <span className={cx('text-[15px] leading-none font-semibold tabular', LEVEL_TEXT[level])}>{p.stock_available.toLocaleString('en-US')}</span>
                          <span className="mt-1 flex items-center gap-1 text-[11px] text-ink-3">
                            <span className={cx('size-1.5 rounded-full', LEVEL_DOT[level])} />
                            {level === 'out' ? 'sold out' : 'left'}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {list.hasMore && (
              <div className="p-3">
                <button type="button" className="w-full rounded-sm border border-line-strong px-3 py-2 text-[13px] font-medium hover:bg-muted" onClick={list.loadMore} disabled={list.loadingMore}>
                  {list.loadingMore ? 'Loading…' : 'Load more products'}
                </button>
              </div>
            )}
          </div>
        </section>

        <div className="min-w-0">
          {!selected ? (
            <Card><EmptyState title="Choose a product" description="Its size-by-size inventory will appear here." /></Card>
          ) : !product ? (
            detail.error ? <Card><ErrorState error={detail.error} onRetry={() => detail.refetch()} /></Card> : <PageSkeleton />
          ) : (
            <div className="flex flex-col gap-4">
              <ProductSummary product={product} cover={selected.cover} lowStock={lowStockThreshold} />
              <StockSection key={product.id} product={product} canEdit={canEdit} lowStock={lowStockThreshold} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Header for the selected product: identity on the left, stock totals across all its variants on the right. */
function ProductSummary({ product, cover, lowStock }: { product: ProductDetail; cover: string | null; lowStock: number }) {
  const offered = new Set(product.sizes.map((s) => s.id));
  const cells = product.stock.filter((s) => offered.has(s.size_id));
  const sum = (k: 'available' | 'on_hand' | 'reserved') => cells.reduce((n, s) => n + s[k], 0);
  const out = cells.filter((s) => s.available <= 0).length;
  const low = cells.filter((s) => s.available > 0 && s.available <= lowStock).length;
  const figures: { label: string; value: number; tone?: string }[] = [
    { label: 'Available', value: sum('available') },
    { label: 'Held by orders', value: sum('reserved') },
    { label: 'Running low', value: low, tone: low ? 'text-warn' : undefined },
    { label: 'Sold out', value: out, tone: out ? 'text-danger' : undefined },
  ];
  return (
    <section className="rounded-md border border-line bg-card">
      <div className="flex items-center gap-4 p-4 sm:px-5">
        <Thumb src={product.photos.find((p) => p.is_cover)?.urls.small ?? cover} alt="" className="size-14" />
        <div className="min-w-0 flex-1">
          <h2 className="line-clamp-2 font-serif text-lg leading-tight sm:text-xl font-semibold tracking-tight">{product.title}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
            <Badge tone={STATUS_TONE[product.status]}>{STATUS_LABEL[product.status]}</Badge>
            <span>
              {product.colours.length ? `${product.colours.length} ${product.colours.length === 1 ? 'colour' : 'colours'}` : 'No colours'} ×{product.sizes.length} {product.sizes.length === 1 ? 'size' : 'sizes'}
            </span>
          </div>
        </div>
        <Link to={`/products/${product.id}`} aria-label="Open product" className="inline-flex shrink-0 items-center gap-1 rounded-sm px-2 py-1.5 text-[13px] font-medium text-ink-2 hover:bg-muted hover:text-ink">
          <span className="hidden sm:inline">Open product</span> <ArrowUpRight className="size-4 sm:size-3.5" />
        </Link>
      </div>
      <dl className="grid grid-cols-2 border-t border-line sm:grid-cols-4">
        {figures.map((f, i) => (
          <div key={f.label} className={cx('px-4 py-3 sm:px-5', i % 2 === 1 && 'border-l border-line', i >= 2 && 'border-t border-line sm:border-t-0', i === 2 && 'sm:border-l')}>
            <dt className="text-[11px] font-medium tracking-wide text-ink-3 uppercase">{f.label}</dt>
            <dd className={cx('mt-1 text-xl font-semibold tabular', f.tone)}>{f.value.toLocaleString('en-US')}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
