import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { api } from '../../data/api.ts';
import { dateTime } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { EmptyState, ErrorState, PageHeader, PageSkeleton } from '../../ui/layout.tsx';

interface Slips {
  store: string;
  slips: {
    id: number;
    number: string;
    name: string;
    phone: string;
    address: string;
    note: string | null;
    placed_at: string;
    area: string;
    cashToCollect: string;
    items: { title_snapshot: string; colour_snapshot: string; size_snapshot: string; qty: number }[];
  }[];
}

/** Printable packing slips, one per page, with the cash amount to collect. */
export default function SlipsPage() {
  const [params] = useSearchParams();
  const ids = (params.get('ids') ?? '')
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0)
    .slice(0, 100);
  const q = useQuery({
    queryKey: ['orders', 'slips', ids],
    queryFn: ({ signal }) => api.get<Slips>('/orders/slips/print', { query: { ids: ids.join(',') }, signal }),
    enabled: ids.length > 0,
  });
  if (!ids.length) return <EmptyState title="No orders chosen" description="Select orders in the list, then choose Packing slips." />;
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const order = new Map(ids.map((id, i) => [id, i]));
  const slips = [...q.data.slips].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  return (
    <>
      <div className="no-print">
        <PageHeader
          back={{ to: '/orders', label: 'Orders' }}
          title="Packing slips"
          description={`${slips.length} ${slips.length === 1 ? 'slip' : 'slips'}, one per page when printed`}
          actions={
            <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
              Print
            </Button>
          }
        />
      </div>
      <div className="flex flex-col gap-4 print:gap-0">
        {slips.map((s) => (
          <article key={s.id} className="rounded-md border border-line bg-white p-6 break-after-page print:rounded-none print:border-0 print:p-0">
            <header className="flex items-start justify-between border-b border-black pb-3">
              <div>
                <p className="font-serif text-xl font-semibold">{q.data.store}</p>
                <p className="text-[12px] text-ink-2">Placed {dateTime(s.placed_at)}</p>
              </div>
              <p className="text-2xl font-semibold">{s.number}</p>
            </header>
            <section className="grid gap-4 py-4 sm:grid-cols-2 print:grid-cols-2">
              <div>
                <p className="text-[11px] font-semibold tracking-wide text-ink-2 uppercase">Deliver to</p>
                <p className="mt-1 font-medium">{s.name}</p>
                <p className="tabular">{s.phone}</p>
                <p className="mt-1 whitespace-pre-line">{s.address}</p>
                <p className="text-ink-2">{s.area}</p>
                {s.note && <p className="mt-2 text-[13px]">Note: {s.note}</p>}
              </div>
              <div className="sm:text-right print:text-right">
                <p className="text-[11px] font-semibold tracking-wide text-ink-2 uppercase">Cash to collect</p>
                <p className="mt-1 text-3xl font-semibold tabular">{s.cashToCollect}</p>
              </div>
            </section>
            <table className="w-full border-t border-line text-sm">
              <thead>
                <tr className="text-left text-[11px] tracking-wide text-ink-2 uppercase">
                  <th className="py-2">Item</th>
                  <th className="py-2">Colour</th>
                  <th className="py-2">Size</th>
                  <th className="py-2 text-right">Qty</th>
                </tr>
              </thead>
              <tbody>
                {s.items.map((it, i) => (
                  <tr key={i} className="border-t border-line">
                    <td className="py-2">{it.title_snapshot}</td>
                    <td className="py-2">{it.colour_snapshot}</td>
                    <td className="py-2">{it.size_snapshot}</td>
                    <td className="py-2 text-right tabular">{it.qty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        ))}
      </div>
    </>
  );
}
