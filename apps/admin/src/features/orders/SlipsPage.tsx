import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { api } from '../../data/api.ts';
import { dateTime } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';
import { EmptyState, ErrorState, InlineAlert, PageHeader, PageSkeleton } from '../../ui/layout.tsx';

interface Slips {
  store: string;
  slips: {
    id: number;
    number: string;
    name: string;
    phone: string;
    address: string;
    street: string | null;
    building: string | null;
    floor: string | null;
    reference_point: string | null;
    note: string | null;
    placed_at: string;
    area: string;
    cashToCollect: string;
    items: { title_snapshot: string; colour_snapshot: string; size_snapshot: string; qty: number; photo: string | null }[];
  }[];
}

const BATCH = 100;

/** Printable packing slips, one per page, with the cash amount to collect. */
export default function SlipsPage() {
  const [params, setParams] = useSearchParams();
  const all = (params.get('ids') ?? '')
    .split(',')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);
  // the server prints up to 100 at a time: longer lists go in batches, with a button for the next one
  const batch = Math.max(1, Math.min(Number(params.get('batch')) || 1, Math.ceil(all.length / BATCH) || 1));
  const ids = all.slice((batch - 1) * BATCH, batch * BATCH);
  const rest = Math.max(0, all.length - batch * BATCH);
  const q = useQuery({
    queryKey: ['orders', 'slips', ids],
    queryFn: ({ signal }) => api.get<Slips>('/orders/slips/print', { query: { ids: ids.join(',') }, signal }),
    enabled: ids.length > 0,
  });
  // opened from one order: go back to it; from the list: back to the list
  const from = Number(params.get('from'));
  const back = Number.isInteger(from) && from > 0 ? { to: `/orders/${from}`, label: 'Order' } : { to: '/orders', label: 'Orders' };
  if (!ids.length) return <EmptyState title="No orders chosen" description="Select orders in the list, then choose Packing slips." />;
  if (q.isLoading) return <PageSkeleton />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.slips.length) return <EmptyState title="None of these orders were found" description="They may have been deleted. Go back to the list and choose again." />;
  const order = new Map(ids.map((id, i) => [id, i]));
  const slips = [...q.data.slips].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  return (
    <>
      <div className="no-print">
        <PageHeader
          back={back}
          title="Packing slips"
          description={`${slips.length} ${slips.length === 1 ? 'slip' : 'slips'}, one per page when printed`}
          actions={
            <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>
              Print
            </Button>
          }
        />
        {all.length > BATCH && (
          <div className="mb-4">
            <InlineAlert
              tone="warn"
              action={
                rest > 0 ? (
                  <Button size="sm" variant="outline" onClick={() => setParams({ ids: all.join(','), batch: String(batch + 1), ...(params.get('from') ? { from: params.get('from')! } : {}) })}>
                    Next {Math.min(rest, BATCH)}
                  </Button>
                ) : undefined
              }
            >
              {rest > 0 ? `First ${ids.length} of ${all.length}: print these, then open the next ${Math.min(rest, BATCH)}.` : `Last ${ids.length} of ${all.length} (batch ${batch}).`}
            </InlineAlert>
          </div>
        )}
        {slips.length < ids.length && <div className="mb-4"><InlineAlert tone="warn">{ids.length - slips.length} of these orders were not found and are left out.</InlineAlert></div>}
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
                <p className="mt-1 font-medium">{s.area}</p>
                {s.street !== null ? (
                  <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-[14px]">
                    {(
                      [
                        ['Street', s.street],
                        ['Building', s.building],
                        ['Floor', s.floor],
                        ['Near', s.reference_point],
                      ] as const
                    ).map(([k, v]) => (
                      <div key={k} className="contents">
                        <dt className="text-ink-2">{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="mt-1 whitespace-pre-line">{s.address}</p>
                )}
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
                    <td className="py-2">
                      <span className="flex items-center gap-3">
                        {/* a photo helps the packer pick the right item */}
                        {it.photo ? <img src={it.photo} alt="" className="size-12 shrink-0 rounded-xs object-cover" /> : <span className="size-12 shrink-0 rounded-xs bg-muted" />}
                        {it.title_snapshot}
                      </span>
                    </td>
                    <td className="py-2">{it.colour_snapshot || '—'}</td>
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
