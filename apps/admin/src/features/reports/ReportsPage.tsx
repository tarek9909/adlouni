import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { api, errorMessage } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import { dayLabel, money, num, cx } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { Card, EmptyState, ErrorState, PageHeader, Skeleton, Stat } from '../../ui/layout.tsx';
import { RangePicker, useRange } from './range.tsx';

const ValueBars = lazy(() => import('./charts.tsx').then((m) => ({ default: m.ValueBars })));
const DayLines = lazy(() => import('./charts.tsx').then((m) => ({ default: m.DayLines })));

type Row = Record<string, string | number>;
interface Report {
  rows: Row[];
  totals?: Record<string, number>;
  /** each person once over the whole range (not the sum of the daily figures) */
  customers?: { new: number; returning: number };
  cancelledRate?: number;
  refusedRate?: number;
}

interface Def {
  name: string;
  label: string;
  chart: 'bars' | 'lines' | 'none';
  x?: string;
  y?: string;
  money?: boolean;
  series?: { key: string; label: string; color: string }[];
  cols: { key: string; label: string; money?: boolean; day?: boolean; /** words, not numbers: left-aligned */ text?: boolean; /** raw value -> what to show */ labels?: Record<string, string> }[];
}

/** Where a promo code came from, as the API names it. */
export const CODE_SOURCE: Record<string, string> = { manual: 'Typed by staff', loyalty: 'Loyalty reward', campaign: 'Campaign', welcome: 'Welcome offer' };

const REPORTS: Def[] = [
  {
    name: 'sales',
    label: 'Sales over time',
    chart: 'lines',
    series: [
      { key: 'orders_placed', label: 'Placed', color: '#000' },
      { key: 'orders_delivered', label: 'Delivered', color: '#1f6b3a' },
    ],
    cols: [
      { key: 'day', label: 'Day', day: true },
      { key: 'orders_placed', label: 'Placed' },
      { key: 'orders_delivered', label: 'Delivered' },
      { key: 'orders_cancelled', label: 'Cancelled' },
      { key: 'orders_refused', label: 'Refused' },
      { key: 'gross_cents', label: 'Gross', money: true },
      { key: 'promo_savings_cents', label: 'Promotions', money: true },
      { key: 'code_discount_cents', label: 'Codes', money: true },
      { key: 'delivery_fee_cents', label: 'Delivery', money: true },
      { key: 'refund_cents', label: 'Refunds', money: true },
      { key: 'net_cents', label: 'Net after refunds', money: true },
    ],
  },
  { name: 'by-category', label: 'By category', chart: 'bars', x: 'category', y: 'revenue', cols: [{ key: 'category', label: 'Category', text: true }, { key: 'qty', label: 'Units' }, { key: 'revenue', label: 'Revenue', money: true }] },
  { name: 'by-product', label: 'By product', chart: 'bars', x: 'title', y: 'revenue', cols: [{ key: 'title', label: 'Product', text: true }, { key: 'qty', label: 'Units' }, { key: 'revenue', label: 'Revenue', money: true }] },
  { name: 'sizes-colours', label: 'Sizes & colours sold', chart: 'none', cols: [{ key: 'size', label: 'Size', text: true }, { key: 'colour', label: 'Colour', text: true }, { key: 'qty', label: 'Units' }, { key: 'revenue', label: 'Revenue', money: true }] },
  { name: 'promotions', label: 'Promotions', chart: 'bars', x: 'name', y: 'sales_cents', cols: [{ key: 'name', label: 'Promotion', text: true }, { key: 'orders', label: 'Orders' }, { key: 'units', label: 'Units' }, { key: 'sales_cents', label: 'Sales', money: true }, { key: 'discount_cents', label: 'Discount given', money: true }] },
  { name: 'codes', label: 'Promo codes', chart: 'none', cols: [{ key: 'source', label: 'Source', text: true, labels: CODE_SOURCE }, { key: 'uses', label: 'Uses' }, { key: 'discount_cents', label: 'Discount', money: true }, { key: 'sales_cents', label: 'Sales', money: true }] },
  {
    name: 'refusals',
    label: 'Refused & cancelled',
    chart: 'lines',
    series: [
      { key: 'cancelled', label: 'Cancelled', color: '#6b6a70' },
      { key: 'refused', label: 'Refused', color: '#ba1a1a' },
    ],
    cols: [{ key: 'day', label: 'Day', day: true }, { key: 'placed', label: 'Placed' }, { key: 'cancelled', label: 'Cancelled' }, { key: 'refused', label: 'Refused' }],
  },
  {
    name: 'returning-customers',
    label: 'Returning customers',
    chart: 'lines',
    series: [
      { key: 'new', label: 'New', color: '#6b6a70' },
      { key: 'returning', label: 'Returning', color: '#000' },
    ],
    cols: [{ key: 'day', label: 'Day', day: true }, { key: 'new', label: 'New' }, { key: 'returning', label: 'Returning' }],
  },
  { name: 'loyalty', label: 'Loyalty', chart: 'none', cols: [{ key: 'source', label: 'Source', text: true, labels: CODE_SOURCE }, { key: 'issued', label: 'Issued' }, { key: 'sent', label: 'Sent' }, { key: 'used', label: 'Used' }] },
];

export default function ReportsPage() {
  const { name = 'sales' } = useParams();
  const navigate = useNavigate();
  const range = useRange('30d');
  const def = REPORTS.find((r) => r.name === name) ?? REPORTS[0]!;
  const q = useQuery({
    queryKey: qk.reports.named(def.name, range.value),
    queryFn: ({ signal }) => api.get<Report>(`/reports/${def.name}`, { query: range.value, signal }),
    staleTime: 2 * 60_000,
    // keep the old table while a new date range loads, but never another report's rows (different columns)
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === def.name ? prev : undefined),
  });
  const [exporting, setExporting] = useState(false);

  async function exportCsv() {
    setExporting(true);
    try {
      const res = await api.raw(`/reports/${def.name}`, { query: { ...range.value, format: 'csv' } });
      const blob = await res.blob();
      if (!blob.size) {
        toast('Nothing to export for these dates.');
        return;
      }
      const url = URL.createObjectURL(blob);
      Object.assign(document.createElement('a'), { href: url, download: `${def.name}_${range.value.from}_${range.value.to}.csv` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(false);
    }
  }

  const rows = q.data?.rows ?? [];
  const t = q.data?.totals;

  return (
    <>
      <PageHeader
        title="Reports"
        description={range.label}
        actions={
          <>
            <RangePicker range={range} />
            <Button variant="outline" icon={<Download className="size-4" />} loading={exporting} onClick={exportCsv}>
              Export CSV
            </Button>
          </>
        }
      />
      <div className="no-scrollbar -mx-4 mb-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div className="flex min-w-max gap-1.5">
          {REPORTS.map((r) => (
            <button
              key={r.name}
              type="button"
              onClick={() => navigate({ pathname: `/reports/${r.name}`, search: window.location.search })}
              className={cx('h-8 rounded-full border px-3 text-[13px] font-medium whitespace-nowrap transition-colors', r.name === def.name ? 'border-primary bg-primary text-white' : 'border-line-strong bg-card text-ink-2 hover:border-ink')}
              aria-pressed={r.name === def.name}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className={cx('flex flex-col gap-4 transition-opacity', q.isFetching && q.data && 'opacity-60')}>
          {def.name === 'sales' && t && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Stat label="Net sales" value={money(t.net)} sub={`${num(t.orders)} orders placed, after refunds`} />
              <Stat label="Refunds" value={money(t.refunds ?? 0)} sub="returned after delivery" />
              <Stat label="Average order" value={money(t.averageOrderCents)} />
              <Stat label="Delivered" value={num(t.delivered)} sub={`${num(t.cancelled)} cancelled · ${num(t.refused)} refused`} />
              <Stat label="Customers" value={num((q.data?.customers?.new ?? 0) + (q.data?.customers?.returning ?? 0))} sub={`${num(q.data?.customers?.returning ?? 0)} returning`} />
            </div>
          )}
          {def.name === 'refusals' && q.data && (
            <div className="grid grid-cols-2 gap-3">
              <Stat label="Cancelled" value={`${((q.data.cancelledRate ?? 0) * 100).toFixed(1)}%`} sub="of orders placed" />
              <Stat label="Refused at the door" value={`${((q.data.refusedRate ?? 0) * 100).toFixed(1)}%`} sub="of orders placed" />
            </div>
          )}
          {def.chart !== 'none' && (
            <Card title={def.label}>
              <div className="h-72">
                {!q.data ? (
                  <Skeleton className="h-full" />
                ) : !rows.length ? (
                  <EmptyState title="No data in this range" />
                ) : (
                  <Suspense fallback={<Skeleton className="h-full" />}>{def.chart === 'bars' ? <ValueBars rows={rows} x={def.x!} y={def.y!} /> : <DayLines rows={rows} series={def.series!} />}</Suspense>
                )}
              </div>
            </Card>
          )}
          <Card padded={false}>
            {!q.data ? (
              <div className="space-y-2 p-5">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-8" />)}</div>
            ) : !rows.length ? (
              <EmptyState title="No data in this range" />
            ) : (
              <div className="max-h-[70dvh] overflow-auto" tabIndex={0} role="region" aria-label="Report table (scrolls)">
                <table className="w-full min-w-max border-collapse text-sm">
                  <thead className="sticky top-0 bg-card">
                    <tr className="border-b border-line">
                      {def.cols.map((c, i) => (
                        <th key={c.key} className={cx('px-3 py-2.5 text-[12px] font-semibold tracking-wide whitespace-nowrap text-ink-2 uppercase', i === 0 || c.text ? 'text-left' : 'text-right')}>
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i} className="border-b border-line last:border-0">
                        {def.cols.map((c, j) => (
                          <td key={c.key} className={cx('px-3 py-2 whitespace-nowrap', j === 0 || c.text ? 'text-left' : 'text-right tabular')}>
                            {c.labels ? (c.labels[String(r[c.key])] ?? String(r[c.key] ?? '—')) : c.money ? money(Number(r[c.key] ?? 0)) : c.day ? dayLabel(String(r[c.key])) : typeof r[c.key] === 'number' ? num(r[c.key] as number) : String(r[c.key] ?? '—')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
