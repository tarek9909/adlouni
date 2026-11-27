import { useQuery } from '@tanstack/react-query';
import { CheckCheck, Columns3, List, Printer, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useCursorList } from '../../data/lists.ts';
import { useSelection, useStoredState, useUrlState } from '../../lib/hooks.ts';
import { addDays, localDay, localInputToIso, money, relative, dateTime } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { SearchInput, Segmented, Select } from '../../ui/fields.tsx';
import { Card, EmptyState, PageHeader, StatusBadge, TabBar } from '../../ui/layout.tsx';
import { ConfirmDialog } from '../../ui/overlay.tsx';
import { BulkBar, DataTable, type Column } from '../../ui/table.tsx';
import { bulkOrderStatus } from './actions.ts';
import { OrdersBoard } from './OrdersBoard.tsx';
import { STATUSES, type OrderRow, type Status } from './types.ts';

const DATE_FILTERS = [
  { value: '', label: 'Any date' },
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
];

function dateRange(v: string): { from?: string; to?: string } {
  if (!v) return {};
  const today = localDay();
  const fromDay = v === 'today' ? today : addDays(today, v === '7d' ? -6 : -29);
  return { from: localInputToIso(`${fromDay}T00:00`) ?? undefined };
}

const columns: Column<OrderRow>[] = [
  {
    key: 'number',
    header: 'Order',
    cell: (o) => (
      <span className="flex items-center gap-3">
        <span className="flex -space-x-3">
          {o.thumbs.slice(0, 2).map((src) => (
            <img key={src} src={src} alt="" loading="lazy" className="size-10 rounded-xs border-2 border-card object-cover" />
          ))}
          {!o.thumbs.length && <span className="size-10 rounded-xs bg-muted" />}
        </span>
        <span className="font-medium">{o.number}</span>
      </span>
    ),
    mobile: 'title',
  },
  {
    key: 'customer',
    header: 'Customer',
    cell: (o) => (
      <div className="min-w-0">
        <div className="truncate">{o.name}</div>
        <div className="text-[12px] text-ink-3 tabular">{o.phone}</div>
      </div>
    ),
    mobile: 'meta',
  },
  { key: 'items', header: 'Items', cell: (o) => o.item_count, align: 'right', mobile: 'hide' },
  { key: 'total', header: 'Total', cell: (o) => money(o.total_cents), align: 'right', mobile: 'side' },
  { key: 'status', header: 'Status', cell: (o) => <StatusBadge status={o.status} />, mobile: 'extra' },
  { key: 'placed', header: 'Placed', cell: (o) => <span title={dateTime(o.placed_at)}>{relative(o.placed_at)}</span>, mobile: 'meta' },
];

export default function OrdersPage() {
  const me = useStaff();
  const navigate = useNavigate();
  const [f, setF] = useUrlState({ status: '', q: '', date: '' });
  const query = useMemo(() => ({ status: f.status || undefined, q: f.q || undefined, ...dateRange(f.date), limit: 50 }), [f.status, f.q, f.date]);
  const counts = useQuery({ queryKey: qk.orders.counts, queryFn: ({ signal }) => api.get<Record<Status, number>>('/orders/counts', { signal }), staleTime: 15_000, refetchInterval: 30_000 });
  const list = useCursorList<OrderRow>(qk.orders.list(query), '/orders', query, { staleTime: 15_000 });
  const [selected, setSelected] = useSelection(JSON.stringify(query));
  const bulk = useAction(bulkOrderStatus);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [view, setView] = useStoredState('adl:orders-view', 'board', ['board', 'list'] as const);
  const boardQuery = useMemo(() => ({ q: f.q || undefined, ...dateRange(f.date) }), [f.q, f.date]);
  const canEdit = can(me, 'orders', 'edit');

  const total = counts.data ? (f.status ? counts.data[f.status as Status] : Object.values(counts.data).reduce((a, b) => a + b, 0)) : undefined;
  const ids = [...selected] as number[];
  const tabs = [{ value: '', label: 'All' }, ...STATUSES.map((s) => ({ value: s, label: s[0]!.toUpperCase() + s.slice(1), count: counts.data?.[s] }))];

  return (
    <>
      <PageHeader
        title="Orders"
        description={view === 'board' ? 'Drag an order to its next stage, or use its ⋯ menu. Refreshes every 30 seconds.' : 'Cash on delivery. New orders refresh every 30 seconds.'}
        actions={
          <Segmented
            ariaLabel="View"
            value={view}
            onChange={setView}
            options={[
              { value: 'board', label: <span className="flex items-center gap-1.5"><Columns3 className="size-4" aria-hidden />Board</span> },
              { value: 'list', label: <span className="flex items-center gap-1.5"><List className="size-4" aria-hidden />List</span> },
            ]}
          />
        }
      />
      {view === 'list' && <TabBar tabs={tabs} value={f.status} onChange={(v) => setF({ status: v })} />}
      <div className="mb-3 flex flex-col gap-2 sm:flex-row">
        <SearchInput className="sm:max-w-sm sm:flex-1" value={f.q} onChange={(q) => setF({ q })} placeholder="Order number, name or phone" />
        <Select aria-label="Placed" className="sm:w-44" value={f.date} onChange={(e) => setF({ date: e.target.value })}>
          {DATE_FILTERS.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </Select>
      </div>

      {view === 'board' ? (
        <OrdersBoard query={boardQuery} canEdit={canEdit} counts={counts.data} />
      ) : (
        <>
          <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
            <Button size="sm" variant="outline" icon={<Printer className="size-4" />} onClick={() => navigate(`/orders/print?ids=${ids.join(',')}`)}>
              Packing slips
            </Button>
            {canEdit && (
              <>
                <Button size="sm" variant="outline" icon={<CheckCheck className="size-4" />} loading={bulk.pending} onClick={() => bulk.run({ ids, to: 'confirmed' }, { onSuccess: () => setSelected(new Set()) })}>
                  Mark confirmed
                </Button>
                <Button size="sm" variant="outline" icon={<XCircle className="size-4" />} onClick={() => setCancelOpen(true)}>
                  Cancel
                </Button>
              </>
            )}
          </BulkBar>

          <Card padded={false} className={list.placeholder ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
            <DataTable
              rows={list.rows}
              columns={columns}
              rowKey={(o) => o.id}
              rowHref={(o) => `/orders/${o.id}`}
              loading={list.loading}
              error={list.error}
              onRetry={() => list.refetch()}
              selected={selected}
              onSelectedChange={setSelected}
              hasMore={list.hasMore}
              onLoadMore={list.loadMore}
              loadingMore={list.loadingMore}
              total={!f.q && !f.date ? total : undefined}
              empty={<EmptyState title={f.q || f.date || f.status ? 'No orders match these filters' : 'No orders yet'} description={f.q ? 'Try the order number (ADL-1042), a name or the last digits of a phone.' : undefined} />}
            />
          </Card>
        </>
      )}

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={`Cancel ${ids.length} ${ids.length === 1 ? 'order' : 'orders'}?`}
        description="Reserved stock goes back on sale and any promo code is given back. Only New and Confirmed orders can be cancelled."
        confirmLabel="Cancel orders"
        danger
        reason={{ label: 'Reason', required: true, placeholder: 'e.g. customer asked to cancel' }}
        onConfirm={async (reason) => {
          const r = await bulk.run({ ids, to: 'cancelled', reason });
          if (r) setSelected(new Set());
          return !!r;
        }}
      />
    </>
  );
}
