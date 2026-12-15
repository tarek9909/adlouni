import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo } from 'react';
import { can, useStaff } from '../../auth/session.ts';
import { useAction } from '../../data/actions.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { useUrlState } from '../../lib/hooks.ts';
import { dateTime, money } from '../../lib/format.ts';
import { ButtonLink } from '../../ui/button.tsx';
import { Badge, Card, EmptyState, PageHeader, TabBar } from '../../ui/layout.tsx';
import { Menu } from '../../ui/overlay.tsx';
import { DataTable, type Column } from '../../ui/table.tsx';
import { discountText, promotionCommand, STATUS_TEXT, STATUS_TONE, type PromotionRow, type PromoStatus } from './shared.ts';

const TARGET: Record<string, string> = { store: 'Whole store', products: 'Chosen products', categories: 'Categories' };

export default function PromotionsPage() {
  const me = useStaff();
  const canEdit = can(me, 'promotions', 'edit');
  const [f, setF] = useUrlState({ status: '' });
  const q = useQuery({ queryKey: qk.promotions.list({}), queryFn: ({ signal }) => api.get<{ items: PromotionRow[] }>('/promotions', { signal }), staleTime: 60_000 });
  const cmd = useAction(promotionCommand);
  const counts = useMemo(() => {
    const c: Record<string, number> = { running: 0, scheduled: 0, paused: 0, ended: 0 };
    for (const p of q.data?.items ?? []) c[p.status] = (c[p.status] ?? 0) + 1;
    return c;
  }, [q.data]);
  const rows = useMemo(() => q.data?.items.filter((p) => !f.status || p.status === f.status), [q.data, f.status]);

  const columns: Column<PromotionRow>[] = [
    { key: 'name', header: 'Promotion', cell: (p) => <span className="font-medium">{p.name}</span>, mobile: 'title' },
    { key: 'discount', header: 'Discount', cell: (p) => discountText(p.kind, p.value, p.min_order_cents), mobile: 'meta' },
    { key: 'target', header: 'Applies to', cell: (p) => TARGET[p.target], mobile: 'hide' },
    {
      key: 'dates',
      header: 'Dates',
      cell: (p) => (
        <span className="text-[13px]">
          {dateTime(p.starts_at)} → {p.ends_at ? dateTime(p.ends_at) : 'no end'}
        </span>
      ),
      mobile: 'meta',
    },
    { key: 'orders', header: 'Orders', cell: (p) => p.orders, align: 'right', mobile: 'hide' },
    { key: 'sales', header: 'Sales', cell: (p) => money(p.sales_cents), align: 'right', mobile: 'side' },
    { key: 'status', header: 'Status', cell: (p) => <Badge tone={STATUS_TONE[p.status]}>{STATUS_TEXT[p.status]}</Badge>, mobile: 'extra' },
    ...(canEdit
      ? [
          {
            key: 'menu',
            header: <span className="sr-only">Actions</span>,
            className: 'w-10',
            mobile: 'hide' as const,
            cell: (p: PromotionRow) => (
              <span onClick={(e) => e.stopPropagation()}>
                <Menu
                  label={`Actions for ${p.name}`}
                  items={[
                    { label: 'Pause', hidden: p.status !== 'running' && p.status !== 'scheduled', onSelect: () => cmd.run({ id: p.id, cmd: 'pause', name: p.name }) },
                    { label: 'Resume', hidden: p.status !== 'paused', onSelect: () => cmd.run({ id: p.id, cmd: 'resume', name: p.name }) },
                    { label: 'End now', danger: true, hidden: p.status === 'ended', onSelect: () => cmd.run({ id: p.id, cmd: 'end', name: p.name }) },
                  ]}
                />
              </span>
            ),
          },
        ]
      : []),
  ];

  const tabs = [{ value: '', label: 'All', count: q.data?.items.length }, ...(['running', 'scheduled', 'paused', 'ended'] as PromoStatus[]).map((s) => ({ value: s, label: STATUS_TEXT[s], count: counts[s] }))];

  return (
    <>
      <PageHeader
        title="Promotions"
        description="Sale prices on items, or an amount off orders of at least a minimum. The best single promotion applies to each item."
        actions={
          canEdit && (
            <ButtonLink to="/promotions/new" icon={<Plus className="size-4" />}>
              New promotion
            </ButtonLink>
          )
        }
      />
      <TabBar tabs={tabs} value={f.status} onChange={(status) => setF({ status })} />
      <Card padded={false}>
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(p) => p.id}
          rowHref={(p) => `/promotions/${p.id}`}
          loading={q.isLoading}
          error={q.error}
          onRetry={() => q.refetch()}
          empty={<EmptyState title={f.status ? `No ${STATUS_TEXT[f.status as PromoStatus].toLowerCase()} promotions` : 'No promotions yet'} action={canEdit && !f.status ? <ButtonLink to="/promotions/new">Create a promotion</ButtonLink> : undefined} />}
        />
      </Card>
    </>
  );
}
