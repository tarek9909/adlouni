import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { ApiError, errorText } from '../../data/api.ts';
import { useConfig, useTracking } from '../../data/queries.ts';
import { cx, dateTime, money } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { ButtonLink, ErrorBox, Icon, Lines, Skeleton } from '../../ui/kit.tsx';
import '../../styles/routes/checkout.css';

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
  const [go, setGo] = useState(false);
  useSeo(q.data ? `Order ${q.data.number}` : 'Your order');
  // the tick draws itself and the progress line fills, once the order is on screen
  useEffect(() => {
    if (!q.data) return;
    const t = setTimeout(() => setGo(true), 250);
    return () => clearTimeout(t);
  }, [q.data]);
  if (q.isLoading)
    return (
      <div className="wrap od">
        <Skeleton style={{ height: 66, width: 66, borderRadius: '50%' }} />
        <Skeleton style={{ height: 64, width: '60%', marginTop: 24 }} />
        <Skeleton style={{ height: 200, marginTop: 40 }} />
      </div>
    );
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <div className="wrap empty empty-page">
        <p className="eyebrow">Order</p>
        <h1 className="d2">
          We can’t find <em>this order</em>
        </h1>
        <p className="muted">Check the link in your message, or contact us on WhatsApp.</p>
      </div>
    );
  if (q.error || !q.data) return <ErrorBox message={errorText(q.error)} onRetry={() => q.refetch()} />;
  const o = q.data;
  const reached = new Map(o.history.map((h) => [h.status, h.at]));
  const current = STEPS.findIndex((x) => x.s === o.status);
  const wa = cfg.data?.store.whatsappNumber?.replace(/\D/g, '');
  const off = o.order_offer_cents + o.code_discount_cents;

  return (
    <div className={cx('wrap od', go && 'go')}>
      <div className="od-top">
        <span className="od-check" aria-hidden>
          <svg viewBox="0 0 64 64">
            <circle cx="32" cy="32" r="30" />
            <path d="m20 33 8 8 16-18" />
          </svg>
        </span>
        <p className="eyebrow">Order {o.number}</p>
        <h1 className="d2" data-rv="lines">
          <Lines
            lines={[
              placed ? (
                <>
                  Thank you, <em>{o.firstName}.</em>
                </>
              ) : (
                <>
                  Your order, <em>{o.firstName}.</em>
                </>
              ),
            ]}
          />
        </h1>
        <p className="lead" role={placed ? 'status' : undefined}>
          {placed
            ? `Your order is placed. We will call or WhatsApp you to confirm it, then deliver to ${o.area}. You pay in cash when it arrives.`
            : `Placed ${dateTime(o.placed_at)}, for delivery to ${o.area}. You pay in cash when it arrives.`}
        </p>
      </div>

      {CLOSED[o.status] ? (
        <p className="notice" style={{ marginBlock: 46, borderLeftColor: 'var(--gold)', background: 'var(--paper)' }}>
          {CLOSED[o.status]}
        </p>
      ) : (
        <ol className="od-steps" aria-label="Order progress">
          {STEPS.map((st, i) => {
            const at = reached.get(st.s);
            return (
              <li key={st.s} className={cx(i <= current && 'done')}>
                <i />
                <span>{st.label}</span>
                {at && <em>{dateTime(at)}</em>}
                {i === current && <span className="sr">current step</span>}
              </li>
            );
          })}
        </ol>
      )}

      <div className="od-in">
        <section className="co-card" aria-labelledby="od-what">
          <h2 className="d4" id="od-what">
            What you ordered
          </h2>
          <ul className="sls">
            {o.items.map((it, i) => (
              <li key={i} className="sl" style={{ gridTemplateColumns: 'minmax(0, 1fr) auto' }}>
                <span className="sl-t">
                  {it.title}
                  <em>
                    {it.colour ? `${it.colour} · ` : ''}Size {it.size} · Qty {it.qty}
                  </em>
                </span>
                <span className="num">{money(it.line_total_cents)}</span>
              </li>
            ))}
          </ul>
          <dl className="tot">
            <div>
              <dt>Subtotal</dt>
              <dd className="num">{money(o.subtotal_cents)}</dd>
            </div>
            {off > 0 && (
              <div className="is-off">
                <dt>Discounts</dt>
                <dd className="num">−{money(off)}</dd>
              </div>
            )}
            <div>
              <dt>Delivery · {o.area}</dt>
              <dd className="num">{o.delivery_fee_cents ? money(o.delivery_fee_cents) : 'Free'}</dd>
            </div>
            <div className="tot-sum">
              <dt>To pay on delivery</dt>
              <dd className="num">{money(o.total_cents)}</dd>
            </div>
          </dl>
        </section>
        <aside className="od-side">
          <div className="od-box">
            <Icon name="truck" />
            <p className="d4">What happens next</p>
            <p className="muted">We confirm by phone, then hand the order to the courier. This page updates at every step, so keep the link.</p>
          </div>
          <div className="od-box">
            <Icon name="swap" />
            <p className="d4">Wrong size?</p>
            <p className="muted">Exchanges are easy. Message us and we swap it.</p>
          </div>
          {wa && (
            <a className="btn btn-out btn-block" href={`https://wa.me/${wa}?text=${encodeURIComponent(`Hello, about my order ${o.number}`)}`} target="_blank" rel="noreferrer">
              <Icon name="whatsapp" /> Ask on WhatsApp
            </a>
          )}
          <ButtonLink to="/" block>
            Continue shopping
          </ButtonLink>
        </aside>
      </div>
    </div>
  );
}
