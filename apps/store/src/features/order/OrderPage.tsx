import { useParams, useSearchParams } from 'react-router';
import { ApiError, errorText } from '../../data/api.ts';
import { useConfig, useTracking } from '../../data/queries.ts';
import { cx, dateTime, money } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { ButtonLink, Container, ErrorBox, Icon, Skeleton } from '../../ui/kit.tsx';

const STEPS = [
  { s: 'new', label: 'Order placed' },
  { s: 'confirmed', label: 'Confirmed' },
  { s: 'shipped', label: 'On its way' },
  { s: 'delivered', label: 'Delivered' },
];
const CLOSED: Record<string, string> = { cancelled: 'This order was cancelled.', refused: 'This order was not accepted at delivery.', returned: 'This order was returned.' };

/** Confirmation and tracking: no address or phone here, only the first name and area. */
export default function OrderPage() {
  const { token = '' } = useParams();
  const [params] = useSearchParams();
  const placed = params.get('placed') === '1';
  const cfg = useConfig();
  const q = useTracking(token);
  useSeo(q.data ? `Order ${q.data.number}` : 'Your order');
  if (q.isLoading)
    return (
      <Container className="max-w-3xl py-12">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="mt-6 h-40" />
      </Container>
    );
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <Container className="py-24 text-center">
        <p className="font-display text-3xl">We can't find this order</p>
        <p className="mt-3 text-ink-2">Check the link in your message, or contact us on WhatsApp.</p>
      </Container>
    );
  if (q.error || !q.data) return <ErrorBox message={errorText(q.error)} onRetry={() => q.refetch()} />;
  const o = q.data;
  const reached = new Map(o.history.map((h) => [h.status, h.at]));
  const current = STEPS.findIndex((x) => x.s === o.status);
  const wa = cfg.data?.store.whatsappNumber?.replace(/\D/g, '');

  return (
    <Container className="max-w-3xl pt-10 sm:pt-16">
      {placed && (
        <div className="mb-8 flex items-start gap-3 bg-ok-soft px-5 py-4 text-ok" role="status">
          <Icon name="check" className="mt-0.5 size-5 shrink-0" />
          <p>
            Thank you, {o.firstName}! Your order is in. We'll call or WhatsApp you to confirm, then deliver to {o.area}.
          </p>
        </div>
      )}
      <p className="text-[13px] tracking-widest text-ink-2 uppercase">Order</p>
      <h1 className="font-display text-4xl font-medium tracking-tight">{o.number}</h1>
      <p className="mt-2 text-ink-2">Placed {dateTime(o.placed_at)}</p>

      {CLOSED[o.status] ? (
        <p className="mt-8 border-l-2 border-accent bg-accent-soft px-4 py-3">{CLOSED[o.status]}</p>
      ) : (
        <ol className="mt-10 grid grid-cols-4 gap-2" aria-label="Order progress">
          {STEPS.map((st, i) => {
            const done = i <= current;
            return (
              <li key={st.s} className="flex flex-col gap-2">
                <span className={cx('h-1 rounded-full', done ? 'bg-ink' : 'bg-line')} />
                <span className={cx('text-[12px] sm:text-[13px]', done ? 'font-medium' : 'text-ink-3')}>{st.label}</span>
                {reached.get(st.s) && <span className="hidden text-[12px] text-ink-3 sm:block">{dateTime(reached.get(st.s)!)}</span>}
                {i === current && <span className="sr-only">current step</span>}
              </li>
            );
          })}
        </ol>
      )}

      <section className="mt-12 border border-line">
        <ul className="divide-y divide-line">
          {o.items.map((it, i) => (
            <li key={i} className="flex justify-between gap-4 px-5 py-4">
              <div>
                <p>{it.title}</p>
                <p className="text-[13px] text-ink-2">
                  {it.colour ? `${it.colour} · ` : ''}{it.size} · Qty {it.qty}
                </p>
              </div>
              <p className="tabular">{money(it.line_total_cents)}</p>
            </li>
          ))}
        </ul>
        <dl className="space-y-2 border-t border-line px-5 py-4 text-[15px]">
          <div className="flex justify-between">
            <dt className="text-ink-2">Subtotal</dt>
            <dd className="tabular">{money(o.subtotal_cents)}</dd>
          </div>
          {o.order_offer_cents + o.code_discount_cents > 0 && (
            <div className="flex justify-between text-accent">
              <dt>Discounts</dt>
              <dd className="tabular">−{money(o.order_offer_cents + o.code_discount_cents)}</dd>
            </div>
          )}
          <div className="flex justify-between">
            <dt className="text-ink-2">Delivery to {o.area}</dt>
            <dd className="tabular">{o.delivery_fee_cents ? money(o.delivery_fee_cents) : 'Free'}</dd>
          </div>
          <div className="flex justify-between border-t border-line pt-3 text-lg font-medium">
            <dt>Cash to pay on delivery</dt>
            <dd className="tabular">{money(o.total_cents)}</dd>
          </div>
        </dl>
      </section>

      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <ButtonLink to="/shop" variant="outline">
          Keep shopping
        </ButtonLink>
        {wa && (
          <a href={`https://wa.me/${wa}?text=${encodeURIComponent(`Hello, about my order ${o.number}`)}`} target="_blank" rel="noreferrer" className="inline-flex h-12 items-center justify-center gap-2 px-6 text-sm font-medium tracking-wide uppercase hover:bg-soft">
            <Icon name="whatsapp" className="size-5" /> Ask on WhatsApp
          </a>
        )}
      </div>
      <p className="mt-6 text-[13px] text-ink-3">Keep this page's link to check your order later.</p>
    </Container>
  );
}
