import { ImageOff, Star } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cx, money } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Checkbox } from '../../ui/fields.tsx';
import { ErrorState, Skeleton } from '../../ui/layout.tsx';
import { ActiveSwitch, FeaturedSwitch } from './ProductToggles.tsx';
import type { ProductRow } from './types.ts';

/** Products as photo cards: the same list, filters, selection and status menu as the table. */
export function ProductGrid({
  rows,
  loading,
  error,
  onRetry,
  empty,
  canEdit,
  selected,
  onSelectedChange,
  hasMore,
  onLoadMore,
  loadingMore,
  menu,
}: {
  rows: ProductRow[] | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  empty: ReactNode;
  canEdit: boolean;
  selected: Set<number | string>;
  onSelectedChange: (s: Set<number | string>) => void;
  hasMore: boolean;
  onLoadMore: () => void;
  loadingMore: boolean;
  menu: (p: ProductRow) => ReactNode;
}) {
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (loading || !rows)
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
        {Array.from({ length: 10 }, (_, i) => (
          <Skeleton key={i} className="aspect-[4/5.6]" />
        ))}
      </div>
    );
  if (!rows.length) return <div className="rounded-md border border-line bg-card">{empty}</div>;
  const toggle = (id: number, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    onSelectedChange(next);
  };
  return (
    <>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
        {rows.map((p) => {
          const isSelected = selected.has(p.id);
          return (
            <li key={p.id} className={cx('group relative flex flex-col overflow-hidden rounded-md border bg-card transition-colors', isSelected ? 'border-ink ring-1 ring-ink' : 'border-line hover:border-line-strong')}>
              <Link to={`/products/${p.id}`} className="relative block aspect-[4/5] bg-muted" aria-label={p.title}>
                {p.cover ? (
                  <img src={p.cover} alt="" loading="lazy" className={cx('size-full object-cover', p.status !== 'published' && 'opacity-60')} />
                ) : (
                  <span className="flex size-full flex-col items-center justify-center gap-1 text-[12px] text-ink-3">
                    <ImageOff className="size-6" aria-hidden />
                    No photo
                  </span>
                )}
                {p.stock_available <= 0 && <span className="absolute bottom-2 left-2 rounded-xs bg-danger px-1.5 py-0.5 text-[11px] font-semibold text-white">Sold out</span>}
                {p.is_featured && (
                  <span className="absolute right-2 bottom-2 flex size-7 items-center justify-center rounded-full bg-card/90" title="Featured on the home page">
                    <Star className="size-4 fill-current" aria-label="Featured" />
                  </span>
                )}
              </Link>
              {canEdit && (
                <span className={cx('absolute top-2 left-2 rounded-xs bg-card/90 p-1 transition-opacity', !isSelected && 'sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100', selected.size > 0 && 'sm:opacity-100')}>
                  <Checkbox checked={isSelected} onChange={(on) => toggle(p.id, on)} ariaLabel={`Select ${p.title}`} />
                </span>
              )}
              {canEdit && <span className="absolute top-2 right-2 rounded-xs bg-card/90">{menu(p)}</span>}
              <div className="flex flex-1 flex-col gap-1.5 p-3">
                <Link to={`/products/${p.id}`} className="line-clamp-2 text-sm leading-snug font-medium hover:underline">
                  {p.title}
                </Link>
                <p className="truncate text-[12px] text-ink-3">{p.category}</p>
                <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                  <span className="text-sm font-semibold tabular">{money(p.price_cents)}</span>
                  <span className={cx('text-[12px] tabular', p.stock_available <= 0 ? 'text-danger' : 'text-ink-2')}>{p.stock_available <= 0 ? '0 left' : `${p.stock_available} in stock`}</span>
                </div>
                <div className="flex flex-col gap-1.5 border-t border-line pt-2 text-[12px] text-ink-2">
                  <span className="flex items-center justify-between gap-2">
                    Active
                    <ActiveSwitch product={p} canEdit={canEdit} />
                  </span>
                  <span className="flex items-center justify-between gap-2">
                    Featured
                    <FeaturedSwitch product={p} canEdit={canEdit} />
                  </span>
                </div>
              </div>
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
