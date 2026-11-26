import { ChevronRight } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { cx } from '../lib/format.ts';
import { useMediaQuery } from '../lib/hooks.ts';
import { Button } from './button.tsx';
import { Checkbox } from './fields.tsx';
import { EmptyState, ErrorState, Skeleton } from './layout.tsx';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  align?: 'left' | 'right' | 'center';
  /** phone card layout: 'title' = first line, 'meta' = second line, 'side' = right-hand value, 'hide' = not shown */
  mobile?: 'title' | 'meta' | 'side' | 'hide' | 'extra';
}

export interface DataTableProps<T> {
  rows: T[] | undefined;
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  rowHref?: (row: T) => string;
  onRowClick?: (row: T) => void;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  selected?: Set<string | number>;
  onSelectedChange?: (s: Set<string | number>) => void;
  empty?: ReactNode;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  total?: number;
  rowClassName?: (row: T) => string | undefined;
}

/**
 * Table on desktop, stacked cards on phones (plan section 11). Selection for bulk actions,
 * sticky header, skeleton rows while loading, cursor "Load more" with a count.
 */
function DataTableInner<T>({
  rows,
  columns,
  rowKey,
  rowHref,
  onRowClick,
  loading,
  error,
  onRetry,
  selected,
  onSelectedChange,
  empty,
  hasMore,
  loadingMore,
  onLoadMore,
  total,
  rowClassName,
}: DataTableProps<T>) {
  const navigate = useNavigate();
  // render one layout only (table or phone cards): half the DOM, and no hidden duplicate rows
  const desktop = useMediaQuery('(min-width: 768px)');
  const selectable = !!onSelectedChange && !!selected;
  const list = rows ?? [];
  const allSelected = selectable && list.length > 0 && list.every((r) => selected!.has(rowKey(r)));
  const someSelected = selectable && !allSelected && list.some((r) => selected!.has(rowKey(r)));
  const toggle = (k: string | number) => {
    const s = new Set(selected);
    if (s.has(k)) s.delete(k);
    else s.add(k);
    onSelectedChange!(s);
  };
  const open = (r: T) => {
    if (onRowClick) onRowClick(r);
    else if (rowHref) navigate(rowHref(r));
  };
  const clickable = !!(rowHref || onRowClick);

  if (error && !rows) return <ErrorState error={error} onRetry={onRetry} />;

  const title = columns.find((c) => c.mobile === 'title') ?? columns[0]!;
  const meta = columns.filter((c) => c.mobile === 'meta');
  const side = columns.find((c) => c.mobile === 'side');
  const extra = columns.filter((c) => c.mobile === 'extra');

  return (
    <div>
      {desktop ? (
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b border-line text-left">
              {selectable && (
                <th className="w-10 px-3 py-2.5">
                  <Checkbox
                    ariaLabel="Select all on this page"
                    checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                    onChange={(v) => onSelectedChange!(v ? new Set(list.map(rowKey)) : new Set())}
                  />
                </th>
              )}
              {columns.map((c) => (
                <th key={c.key} scope="col" className={cx('px-3 py-2.5 text-[12px] font-semibold tracking-wide whitespace-nowrap text-ink-2 uppercase', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.className)}>
                  {c.header}
                </th>
              ))}
              {clickable && <th className="w-8" aria-hidden />}
            </tr>
          </thead>
          <tbody>
            {loading && !rows
              ? Array.from({ length: 8 }, (_, i) => (
                  <tr key={i} className="border-b border-line">
                    {selectable && <td className="px-3 py-3" />}
                    {columns.map((c) => (
                      <td key={c.key} className="px-3 py-3">
                        <Skeleton className="h-4 w-full max-w-40" />
                      </td>
                    ))}
                    {clickable && <td />}
                  </tr>
                ))
              : list.map((r) => {
                  const k = rowKey(r);
                  return (
                    <tr
                      key={k}
                      onClick={clickable ? () => open(r) : undefined}
                      className={cx('border-b border-line transition-colors last:border-0', clickable && 'cursor-pointer hover:bg-surface', selectable && selected!.has(k) && 'bg-surface', rowClassName?.(r))}
                    >
                      {selectable && (
                        <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                          <Checkbox ariaLabel="Select row" checked={selected!.has(k)} onChange={() => toggle(k)} />
                        </td>
                      )}
                      {columns.map((c) => (
                        <td key={c.key} className={cx('px-3 py-2.5 align-middle', c.align === 'right' && 'text-right tabular', c.align === 'center' && 'text-center', c.className)}>
                          {c.cell(r)}
                        </td>
                      ))}
                      {clickable && (
                        <td className="pr-2 text-ink-3">
                          <ChevronRight className="size-4" />
                        </td>
                      )}
                    </tr>
                  );
                })}
          </tbody>
        </table>
      </div>

      ) : (
      <ul className="divide-y divide-line">
        {loading && !rows
          ? Array.from({ length: 6 }, (_, i) => (
              <li key={i} className="space-y-2 px-4 py-3">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </li>
            ))
          : list.map((r) => {
              const k = rowKey(r);
              return (
                <li key={k} className={cx('flex items-center gap-3 px-4 py-3', clickable && 'active:bg-surface', selectable && selected!.has(k) && 'bg-surface', rowClassName?.(r))} onClick={clickable ? () => open(r) : undefined}>
                  {selectable && (
                    <span onClick={(e) => e.stopPropagation()}>
                      <Checkbox ariaLabel="Select row" checked={selected!.has(k)} onChange={() => toggle(k)} />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="min-w-0 truncate font-medium">{title.cell(r)}</div>
                    {meta.length > 0 && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-2">
                        {meta.map((c) => (
                          <span key={c.key} className="min-w-0">
                            {c.cell(r)}
                          </span>
                        ))}
                      </div>
                    )}
                    {extra.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{extra.map((c) => <span key={c.key}>{c.cell(r)}</span>)}</div>}
                  </div>
                  {side && <div className="shrink-0 text-right text-sm tabular">{side.cell(r)}</div>}
                  {clickable && <ChevronRight className="size-4 shrink-0 text-ink-3" />}
                </li>
              );
            })}
      </ul>
      )}

      {!loading && rows && rows.length === 0 && (empty ?? <EmptyState title="Nothing here yet" />)}

      {rows && rows.length > 0 && (hasMore || total !== undefined) && (
        <div className="flex flex-col items-center gap-2 border-t border-line px-4 py-3 text-[13px] text-ink-2 sm:flex-row sm:justify-between">
          <span>{total !== undefined ? `Showing ${rows.length.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}` : `Showing ${rows.length.toLocaleString('en-US')}`}</span>
          {hasMore && onLoadMore && (
            <Button variant="outline" size="sm" loading={loadingMore} onClick={onLoadMore}>
              Load more
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export const DataTable = memo(DataTableInner) as typeof DataTableInner;

/** Bar that appears when rows are selected */
export function BulkBar({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  if (!count) return null;
  return (
    <div className="sticky top-14 z-20 mb-3 flex animate-pop-in flex-wrap items-center gap-2 rounded-md bg-primary px-3 py-2 text-white md:top-2">
      <span className="text-[13px] font-medium">{count} selected</span>
      <button type="button" className="text-[13px] text-white/70 underline hover:text-white" onClick={onClear}>
        Clear
      </button>
      <div className="ml-auto flex flex-wrap gap-2 [&_button]:border-white/30 [&_button]:bg-white/10 [&_button]:text-white [&_button:hover]:bg-white/20">{children}</div>
    </div>
  );
}
