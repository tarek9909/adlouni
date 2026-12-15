import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';
import { Link } from 'react-router';
import { can, useStaff } from '../../auth/session.ts';
import { api } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { dateOnly, money, num } from '../../lib/format.ts';
import { AREA_LINKS } from '../../app/areas.ts';
import { Badge, Card, EmptyState, ErrorState, PageHeader, Skeleton, Stat } from '../../ui/layout.tsx';
import { RangePicker, useRange } from '../reports/range.tsx';

const SalesChart = lazy(() => import('../reports/charts.tsx').then((m) => ({ default: m.SalesLine })));

interface Overview {
  range: { from: string; to: string };
  salesCents: number;
  orders: number;
  averageOrderCents: number;
  waitingConfirmation: number;
  salesByDay: { day: string; salesCents: number; orders: number }[];
  topProducts: { productId: number; title: string; qty: number; revenue: number }[];
  lowStock: { product_id: number; title: string; colour: string; size: string; available: number }[];
  loyalty: { issued: number; used: number };
}

interface PromoRow {
  id: number;
  name: string;
  status: string;
  ends_at: string | null;
  kind: string;
  value: number;
}

export default function OverviewPage() {
  const me = useStaff();
  if (!can(me, 'reports')) return <Welcome />;
  return <Dashboard />;
}

function Welcome() {
  const me = useStaff();
  const links = AREA_LINKS.filter((l) => l.to !== '/' && can(me, l.need));
  return (
    <>
      <PageHeader title={`Hello, ${me.name.split(' ')[0]}`} description="Here are the areas you can work in." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {links.map((l) => {
          const Icon = l.icon;
          return (
            <Link key={l.to} to={l.to} className="flex items-center gap-3 rounded-md border border-line bg-card p-4 transition-colors hover:border-ink">
              <Icon className="size-5" strokeWidth={1.75} />
              <span className="font-medium">{l.label}</span>
            </Link>
          );
        })}
        {!links.length && <EmptyState title="No areas yet" description="Ask the store owner to give you access." />}
      </div>
    </>
  );
}

function Dashboard() {
  const me = useStaff();
  const range = useRange();
  const q = useQuery({
    queryKey: qk.reports.overview(range.value),
    queryFn: ({ signal }) => api.get<Overview>('/reports/overview', { query: range.value, signal }),
    staleTime: 2 * 60_000,
    placeholderData: (prev) => prev,
  });
  const promos = useQuery({
    queryKey: qk.promotions.list({}),
    queryFn: ({ signal }) => api.get<{ items: PromoRow[] }>('/promotions', { signal }),
    select: (r) => ({ items: r.items.filter((p) => p.status === 'running') }),
    enabled: can(me, 'promotions'),
    staleTime: 2 * 60_000,
  });
  const d = q.data;

  return (
    <>
      <PageHeader title="Overview" description={d ? `${range.label}` : undefined} actions={<RangePicker range={range} />} />
      {q.error && !d ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className={q.isFetching && d ? 'opacity-70 transition-opacity' : 'transition-opacity'}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {d ? (
              <>
                <Stat label="Sales" value={money(d.salesCents)} sub="Excludes cancelled and refused" />
                <Stat label="Orders" value={num(d.orders)} />
                <Stat label="Average order" value={money(d.averageOrderCents)} />
                <Stat label="Waiting to confirm" value={num(d.waitingConfirmation)} sub={can(me, 'orders') ? 'Right now, any date. Open New orders →' : 'Right now, any date'} to={can(me, 'orders') ? '/orders?status=new' : undefined} />
              </>
            ) : (
              Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-[104px]" />)
            )}
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card title="Sales by day" className="lg:col-span-2">
              <div className="h-64">
                {d ? (
                  d.salesByDay.length ? (
                    <Suspense fallback={<Skeleton className="h-full" />}>
                      <SalesChart rows={d.salesByDay} />
                    </Suspense>
                  ) : (
                    <EmptyState title="No sales in this range" />
                  )
                ) : (
                  <Skeleton className="h-full" />
                )}
              </div>
            </Card>
            <Card title="Top products" padded={false}>
              {d ? (
                d.topProducts.length ? (
                  <ol className="divide-y divide-line">
                    {d.topProducts.map((p, i) => (
                      <li key={p.productId} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                        <span className="w-4 text-[12px] text-ink-3 tabular">{i + 1}</span>
                        <div className="min-w-0 flex-1">
                          {can(me, 'products') ? (
                            <Link to={`/products/${p.productId}`} className="block truncate text-sm font-medium hover:underline">
                              {p.title}
                            </Link>
                          ) : (
                            <span className="block truncate text-sm font-medium">{p.title}</span>
                          )}
                          <span className="text-[12px] text-ink-3">{num(p.qty)} sold</span>
                        </div>
                        <span className="text-sm tabular">{money(p.revenue)}</span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <EmptyState title="No products sold yet" />
                )
              ) : (
                <div className="space-y-2 p-5">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-8" />)}</div>
              )}
            </Card>
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <Card title="Low stock" padded={false}>
              {d ? (
                d.lowStock.length ? (
                  <ul className="divide-y divide-line">
                    {d.lowStock.map((s, i) => (
                      <li key={i} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                        <div className="min-w-0 flex-1">
                          {can(me, 'products') ? (
                            <Link to={`/products/${s.product_id}#stock`} className="block truncate text-sm font-medium hover:underline">
                              {s.title}
                            </Link>
                          ) : (
                            <span className="block truncate text-sm font-medium">{s.title}</span>
                          )}
                          <span className="text-[12px] text-ink-3">
                            {s.colour} · {s.size}
                          </span>
                        </div>
                        <Badge tone={s.available <= 0 ? 'danger' : 'warn'}>{s.available <= 0 ? 'Sold out' : `${s.available} left`}</Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState title="Stock looks healthy" />
                )
              ) : (
                <div className="space-y-2 p-5">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-8" />)}</div>
              )}
            </Card>
            <Card title="Promotions running now" padded={false} actions={can(me, 'promotions') ? <Link className="text-[13px] text-ink-2 hover:underline" to="/promotions">All</Link> : undefined}>
              {!can(me, 'promotions') ? (
                <EmptyState title="No access to promotions" />
              ) : promos.error && !promos.data ? (
                <ErrorState error={promos.error} onRetry={() => promos.refetch()} />
              ) : promos.data ? (
                promos.data.items.length ? (
                  <ul className="divide-y divide-line">
                    {promos.data.items.slice(0, 6).map((p) => (
                      <li key={p.id} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                        <Link to={`/promotions/${p.id}`} className="min-w-0 flex-1 truncate text-sm font-medium hover:underline">
                          {p.name}
                        </Link>
                        <span className="text-[12px] text-ink-3">{p.ends_at ? `ends ${dateOnly(p.ends_at)}` : 'no end date'}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState title="No promotions running" />
                )
              ) : (
                <div className="space-y-2 p-5">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-8" />)}</div>
              )}
            </Card>
            <Card title="Loyalty codes">
              {d ? (
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-[12px] text-ink-2">Issued</p>
                    <p className="mt-1 text-2xl font-semibold tabular">{num(d.loyalty.issued)}</p>
                  </div>
                  <div>
                    <p className="text-[12px] text-ink-2">Used</p>
                    <p className="mt-1 text-2xl font-semibold tabular">{num(d.loyalty.used)}</p>
                  </div>
                  <p className="col-span-2 text-[12px] text-ink-3">Codes created in this range and how many were used.</p>
                </div>
              ) : (
                <Skeleton className="h-20" />
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
