import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, ImageOff, LayoutGrid, Table2 } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useCursorList } from '../../data/lists.ts';
import { useStaff, can } from '../../auth/session.ts';
import { Thumb } from '../../domain/ProductPicker.tsx';
import { cx, money, relative } from '../../lib/format.ts';
import { useStoredState, useUrlState } from '../../lib/hooks.ts';
import { Button } from '../../ui/button.tsx';
import { SearchInput, Segmented } from '../../ui/fields.tsx';
import { Badge, EmptyState, ErrorState, PageHeader, PageSkeleton, Skeleton, TabBar } from '../../ui/layout.tsx';
import { Dialog } from '../../ui/overlay.tsx';
import { DataTable, type Column } from '../../ui/table.tsx';
import { StockSection } from './StockSection.tsx';
import { STATUS_LABEL, STATUS_TONE, type ProductDetail, type StockRow } from './types.ts';

type Health = 'out' | 'gaps' | 'low' | 'ok';
/** One word for a product's stock: all sold out, some sizes sold out, some sizes low, or fine. */
const healthOf = (p: StockRow): Health => (p.stock_available <= 0 ? 'out' : p.variants_out > 0 ? 'gaps' : p.variants_low > 0 ? 'low' : 'ok');
const HEALTH: Record<Health, { label: string; tone: 'danger' | 'warn' | 'ok'; text: string }> = {
  out: { label: 'Sold out', tone: 'danger', text: 'text-danger' },
  gaps: { label: 'Sizes sold out', tone: 'warn', text: 'text-ink' },
  low: { label: 'Running low', tone: 'warn', text: 'text-warn' },
  ok: { label: 'In stock', tone: 'ok', text: 'text-ink' },
};
const n = (v: number) => v.toLocaleString('en-US');
const variantsLabel = (p: StockRow) =>
  `${p.colour_count ? `${p.colour_count} ${p.colour_count === 1 ? 'colour' : 'colours'} × ` : ''}${p.size_count} ${p.size_count === 1 ? 'size' : 'sizes'}`;

/** Inventory overview as a table or a photo grid; choosing a product opens its size-by-colour stock in a popup. */
export default function StockPage() {
  const me = useStaff();
  const canEdit = can(me, 'products', 'edit');
  const lowStockThreshold = me.store?.lowStockThreshold ?? 3;
  const [layout, setLayout] = useStoredState('adl:stock-view', 'table', ['table', 'grid'] as const);
  const [filters, setFilters] = useUrlState({ q: '', view: 'all', p: '' });
  const query = useMemo(() => ({ q: filters.q || undefined, lowStock: filters.view === 'low' ? 'true' : undefined, stats: 'true', limit: 50 }), [filters.q, filters.view]);
  const list = useCursorList<StockRow>(qk.products.list({ stock: query }), '/products', query, { staleTime: 30_000 });
  const rows = list.rows;
  const selectedId = filters.p ? Number(filters.p) : null;
  const open = (p: StockRow) => setFilters({ p: String(p.id) });

  const empty = (
    <EmptyState
      title={filters.q ? 'No products match' : filters.view === 'low' ? 'Nothing is running low' : 'No products yet'}
      description={filters.q ? 'Try another search.' : filters.view === 'low' ? `Every size has more than ${lowStockThreshold} available.` : 'Create a product to start tracking its stock.'}
    />
  );

  const columns: Column<StockRow>[] = [
    {
      key: 'product',
      header: 'Product',
      cell: (p) => (
        <span className="flex min-w-0 items-center gap-3">
          <Thumb src={p.cover} alt="" />
          <span className="min-w-0">
            <span className="block truncate font-medium">{p.title}</span>
            <span className="flex items-center gap-1.5 truncate text-[12px] text-ink-3">
              {p.category}
              {p.status !== 'published' && <> · {STATUS_LABEL[p.status]}</>}
            </span>
          </span>
        </span>
      ),
      mobile: 'title',
    },
    { key: 'variants', header: 'Variants', cell: (p) => <span className="text-ink-2">{variantsLabel(p)}</span>, mobile: 'meta' },
    { key: 'on_hand', header: 'On hand', cell: (p) => n(p.stock_on_hand), align: 'right', mobile: 'hide', className: 'tabular' },
    { key: 'held', header: 'Held', cell: (p) => (p.stock_reserved ? n(p.stock_reserved) : <span className="text-ink-3">0</span>), align: 'right', mobile: 'hide', className: 'tabular' },
    {
      key: 'available',
      header: 'Available',
      cell: (p) => <span className={cx('font-semibold tabular', HEALTH[healthOf(p)].text)}>{n(p.stock_available)}</span>,
      align: 'right',
      mobile: 'side',
    },
    { key: 'health', header: 'Sizes', cell: (p) => <VariantHealth p={p} />, mobile: 'extra', className: 'w-56' },
    { key: 'price', header: 'Price', cell: (p) => money(p.price_cents), align: 'right', mobile: 'hide', className: 'tabular' },
    { key: 'updated', header: 'Updated', cell: (p) => <span className="text-ink-3">{relative(p.updated_at)}</span>, mobile: 'hide' },
  ];

  return (
    <div className="pb-10">
      <PageHeader
        title="Stock"
        description="See inventory by product and update quantities for each size."
        actions={
          <Segmented
            ariaLabel="Layout"
            value={layout}
            onChange={setLayout}
            options={[
              { value: 'table', label: <span className="flex items-center gap-1.5"><Table2 className="size-4" aria-hidden />Table</span> },
              { value: 'grid', label: <span className="flex items-center gap-1.5"><LayoutGrid className="size-4" aria-hidden />Grid</span> },
            ]}
          />
        }
      />
      <TabBar
        value={filters.view}
        onChange={(view) => setFilters({ view, p: '' })}
        tabs={[
          { value: 'all', label: 'All products' },
          { value: 'low', label: 'Running low' },
        ]}
      />

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <SearchInput className="w-full sm:w-72" value={filters.q} onChange={(q) => setFilters({ q, p: '' })} placeholder="Search products" />
        <p className="text-[12px] text-ink-3">
          {filters.view === 'low' ? `Products with a size at ${lowStockThreshold} or fewer` : 'Newest first'}
          {!!rows?.length && ` · ${rows.length}${list.hasMore ? '+' : ''} products`}
        </p>
      </div>

      {!!rows?.length && <Totals rows={rows} more={list.hasMore} lowStock={lowStockThreshold} />}

      <div className={list.placeholder ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
        {layout === 'table' ? (
          <DataTable
            rows={rows}
            columns={columns}
            rowKey={(p) => p.id}
            onRowClick={open}
            loading={list.loading}
            error={list.error}
            onRetry={() => list.refetch()}
            empty={empty}
            hasMore={list.hasMore}
            loadingMore={list.loadingMore}
            onLoadMore={list.loadMore}
          />
        ) : (
          <StockGrid rows={rows} loading={list.loading} error={list.error} onRetry={() => list.refetch()} empty={empty} onOpen={open} hasMore={list.hasMore} onLoadMore={list.loadMore} loadingMore={list.loadingMore} />
        )}
      </div>

      <StockDialog id={selectedId} row={rows?.find((p) => p.id === selectedId)} canEdit={canEdit} lowStock={lowStockThreshold} onClose={() => setFilters({ p: '' })} />
    </div>
  );
}

/** Totals across the products on screen, so the shop's overall position reads at a glance. */
function Totals({ rows, more, lowStock }: { rows: StockRow[]; more: boolean; lowStock: number }) {
  const t = rows.reduce(
    (a, p) => ({ avail: a.avail + p.stock_available, held: a.held + p.stock_reserved, low: a.low + p.variants_low, out: a.out + p.variants_out, outProducts: a.outProducts + (p.stock_available <= 0 ? 1 : 0) }),
    { avail: 0, held: 0, low: 0, out: 0, outProducts: 0 },
  );
  const figures: { label: string; value: number; sub: string; tone?: string }[] = [
    { label: 'Available', value: t.avail, sub: 'units ready to sell' },
    { label: 'Held by orders', value: t.held, sub: 'units reserved, not yet sent' },
    { label: 'Sizes running low', value: t.low, sub: `${lowStock} or fewer left`, tone: t.low ? 'text-warn' : undefined },
    { label: 'Sizes sold out', value: t.out, sub: t.outProducts ? `${t.outProducts} ${t.outProducts === 1 ? 'product' : 'products'} fully sold out` : 'no product fully sold out', tone: t.out ? 'text-danger' : undefined },
  ];
  return (
    <section aria-label="Stock totals" className="mb-4 rounded-md border border-line bg-card">
      <dl className="grid grid-cols-2 lg:grid-cols-4">
        {figures.map((f, i) => (
          <div key={f.label} className={cx('px-4 py-3 sm:px-5', i % 2 === 1 && 'border-l border-line', i >= 2 && 'border-t border-line lg:border-t-0', i === 2 && 'lg:border-l')}>
            <dt className="text-[11px] font-medium tracking-wide text-ink-3 uppercase">{f.label}</dt>
            <dd className={cx('mt-1 text-xl font-semibold tabular', f.tone)}>{n(f.value)}</dd>
            <dd className="mt-0.5 text-[12px] text-ink-3">{f.sub}</dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-line px-4 py-2 text-[12px] text-ink-3 sm:px-5">
        Across the {rows.length}
        {more ? ' products loaded so far' : rows.length === 1 ? ' product shown' : ' products shown'}. Sizes count each colour and size on sale.
      </p>
    </section>
  );
}

/** A bar split into sizes in stock, running low and sold out, with the counts beside it. */
function VariantHealth({ p, className }: { p: StockRow; className?: string }) {
  const total = p.variant_count;
  if (!total) return <span className={cx('text-[12px] text-ink-3', className)}>No sizes on sale</span>;
  const ok = total - p.variants_low - p.variants_out;
  const pct = (v: number) => `${(v / total) * 100}%`;
  return (
    <span className={cx('flex min-w-0 flex-col gap-1', className)}>
      <span className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={`${ok} of ${total} sizes in stock, ${p.variants_low} running low, ${p.variants_out} sold out`}>
        {ok > 0 && <span className="h-full bg-ok" style={{ width: pct(ok) }} />}
        {p.variants_low > 0 && <span className="h-full bg-warn" style={{ width: pct(p.variants_low) }} />}
        {p.variants_out > 0 && <span className="h-full bg-danger" style={{ width: pct(p.variants_out) }} />}
      </span>
      <span className="text-[12px] whitespace-nowrap text-ink-3">
        {ok}/{total} in stock
        {p.variants_low > 0 && <span className="text-warn"> · {p.variants_low} low</span>}
        {p.variants_out > 0 && <span className="text-danger"> · {p.variants_out} out</span>}
      </span>
    </span>
  );
}

function StockGrid({
  rows,
  loading,
  error,
  onRetry,
  empty,
  onOpen,
  hasMore,
  onLoadMore,
  loadingMore,
}: {
  rows: StockRow[] | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  empty: ReactNode;
  onOpen: (p: StockRow) => void;
  hasMore: boolean;
  onLoadMore: () => void;
  loadingMore: boolean;
}) {
  if (error && !rows) return <ErrorState error={error} onRetry={onRetry} />;
  if (loading || !rows)
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
        {Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="aspect-[4/5.4]" />)}
      </div>
    );
  if (!rows.length) return <div className="rounded-md border border-line bg-card">{empty}</div>;
  return (
    <>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
        {rows.map((p) => {
          const h = healthOf(p);
          return (
            <li key={p.id}>
              <button type="button" onClick={() => onOpen(p)} className="group flex h-full w-full flex-col overflow-hidden rounded-md border border-line bg-card text-left transition-colors hover:border-line-strong focus-visible:border-ink">
                <span className="relative block aspect-[4/3] w-full bg-muted">
                  {p.cover ? (
                    <img src={p.cover} alt="" loading="lazy" decoding="async" className={cx('size-full object-cover', p.status !== 'published' && 'opacity-60')} />
                  ) : (
                    <span className="flex size-full flex-col items-center justify-center gap-1 text-[12px] text-ink-3">
                      <ImageOff className="size-6" aria-hidden />
                      No photo
                    </span>
                  )}
                  <Badge tone={HEALTH[h].tone} className="absolute top-2 left-2 shadow-sm">{HEALTH[h].label}</Badge>
                  {p.status !== 'published' && <Badge tone={STATUS_TONE[p.status]} className="absolute top-2 right-2 bg-card/90">{STATUS_LABEL[p.status]}</Badge>}
                </span>
                <span className="flex flex-1 flex-col gap-2 p-3">
                  <span className="min-w-0">
                    <span className="line-clamp-2 text-sm leading-snug font-medium group-hover:underline">{p.title}</span>
                    <span className="mt-0.5 block truncate text-[12px] text-ink-3">{p.category} · {variantsLabel(p)}</span>
                  </span>
                  <span className="flex items-baseline justify-between gap-2">
                    <span>
                      <span className={cx('text-xl leading-none font-semibold tabular', HEALTH[h].text)}>{n(p.stock_available)}</span>
                      <span className="ml-1 text-[12px] text-ink-3">available</span>
                    </span>
                    <span className="text-[12px] text-ink-2 tabular">{money(p.price_cents)}</span>
                  </span>
                  <span className="grid grid-cols-2 gap-2 border-y border-line py-2 text-[12px]">
                    <span>
                      <span className="block text-ink-3">On hand</span>
                      <span className="font-medium tabular">{n(p.stock_on_hand)}</span>
                    </span>
                    <span>
                      <span className="block text-ink-3">Held by orders</span>
                      <span className="font-medium tabular">{n(p.stock_reserved)}</span>
                    </span>
                  </span>
                  <VariantHealth p={p} className="mt-auto" />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {hasMore && (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" size="sm" loading={loadingMore} onClick={onLoadMore}>
            Load more
          </Button>
        </div>
      )}
    </>
  );
}

/** The stock editor for one product, in a popup over the list. */
function StockDialog({ id, row, canEdit, lowStock, onClose }: { id: number | null; row: StockRow | undefined; canEdit: boolean; lowStock: number; onClose: () => void }) {
  const detail = useQuery({
    queryKey: qk.products.detail(id ?? 0),
    queryFn: ({ signal }) => api.getWithEtag<ProductDetail>(`/products/${id}`, { signal }),
    enabled: id !== null,
    staleTime: 15_000,
  });
  const product = detail.data?.data;
  return (
    <Dialog open={id !== null} onOpenChange={(v) => !v && onClose()} title={canEdit ? 'Update stock' : 'Stock'} size="xl">
      {!product ? (
        detail.error ? <ErrorState error={detail.error} onRetry={() => detail.refetch()} /> : <PageSkeleton />
      ) : (
        <div className="flex flex-col gap-4">
          <ProductSummary product={product} cover={row?.cover ?? null} lowStock={lowStock} />
          <StockSection key={product.id} product={product} canEdit={canEdit} lowStock={lowStock} />
        </div>
      )}
    </Dialog>
  );
}

/** Header for the selected product: identity on the left, stock totals across all its variants on the right. */
function ProductSummary({ product, cover, lowStock }: { product: ProductDetail; cover: string | null; lowStock: number }) {
  const offered = new Set(product.sizes.map((s) => s.id));
  const cells = product.stock.filter((s) => offered.has(s.size_id));
  const sum = (k: 'available' | 'on_hand' | 'reserved') => cells.reduce((t, s) => t + s[k], 0);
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
          <h2 className="line-clamp-2 font-serif text-lg leading-tight font-semibold tracking-tight sm:text-xl">{product.title}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-ink-3">
            <Badge tone={STATUS_TONE[product.status]}>{STATUS_LABEL[product.status]}</Badge>
            <span>
              {product.colours.length ? `${product.colours.length} ${product.colours.length === 1 ? 'colour' : 'colours'}` : 'No colours'} × {product.sizes.length} {product.sizes.length === 1 ? 'size' : 'sizes'}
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
