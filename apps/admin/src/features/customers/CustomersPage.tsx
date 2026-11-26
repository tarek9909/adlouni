import { useMemo } from 'react';
import { qk } from '../../data/keys.ts';
import { useCursorList } from '../../data/lists.ts';
import { useUrlState } from '../../lib/hooks.ts';
import { money, relative } from '../../lib/format.ts';
import { SearchInput } from '../../ui/fields.tsx';
import { Badge, Card, EmptyState, PageHeader, TabBar } from '../../ui/layout.tsx';
import { DataTable, type Column } from '../../ui/table.tsx';

interface CustomerRow {
  id: number;
  name: string;
  phone: string;
  order_count: number;
  delivered_count: number;
  refused_count: number;
  total_spent_cents: number;
  last_order_at: string | null;
  is_blocked: boolean;
}

const columns: Column<CustomerRow>[] = [
  {
    key: 'name',
    header: 'Name',
    cell: (c) => (
      <span className="flex items-center gap-2">
        <span className="truncate font-medium">{c.name}</span>
        {c.is_blocked && <Badge tone="danger">Blocked</Badge>}
      </span>
    ),
    mobile: 'title',
  },
  { key: 'phone', header: 'Phone', cell: (c) => <span className="tabular">{c.phone}</span>, mobile: 'meta' },
  { key: 'orders', header: 'Orders', cell: (c) => c.order_count, align: 'right', mobile: 'meta' },
  { key: 'delivered', header: 'Delivered', cell: (c) => c.delivered_count, align: 'right', mobile: 'hide' },
  { key: 'refused', header: 'Refused', cell: (c) => (c.refused_count ? <span className="text-danger">{c.refused_count}</span> : 0), align: 'right', mobile: 'hide' },
  { key: 'spent', header: 'Spent', cell: (c) => money(c.total_spent_cents), align: 'right', mobile: 'side' },
  { key: 'last', header: 'Last order', cell: (c) => relative(c.last_order_at), mobile: 'hide' },
];

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'returning', label: 'Returning' },
  { value: 'inactive', label: 'Inactive 60+ days' },
  { value: 'blocked', label: 'Blocked' },
];

export default function CustomersPage() {
  const [f, setF] = useUrlState({ q: '', filter: '' });
  const query = useMemo(() => ({ q: f.q || undefined, filter: f.filter || undefined, limit: 50 }), [f.q, f.filter]);
  const list = useCursorList<CustomerRow>(qk.customers.list(query), '/customers', query, { staleTime: 60_000 });
  return (
    <>
      <PageHeader title="Customers" description="Everyone who has ordered, by phone number. No account needed." />
      <TabBar tabs={FILTERS} value={f.filter} onChange={(filter) => setF({ filter })} />
      <SearchInput className="mb-3 sm:max-w-sm" value={f.q} onChange={(q) => setF({ q })} placeholder="Name or phone" />
      <Card padded={false} className={list.placeholder ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
        <DataTable
          rows={list.rows}
          columns={columns}
          rowKey={(c) => c.id}
          rowHref={(c) => `/customers/${c.id}`}
          loading={list.loading}
          error={list.error}
          onRetry={() => list.refetch()}
          hasMore={list.hasMore}
          onLoadMore={list.loadMore}
          loadingMore={list.loadingMore}
          empty={<EmptyState title={f.q || f.filter ? 'No customers match' : 'No customers yet'} />}
        />
      </Card>
    </>
  );
}
