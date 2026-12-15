import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { hasPage } from '../../app/links.ts';
import { ApiError, api, errorText } from '../../data/api.ts';
import { cart, cartCount, useCart, type CartLine } from '../../data/cart.ts';
import { promoCode, usePromoCode } from '../../data/code.ts';
import { useConfig, useQuote } from '../../data/queries.ts';
import type { PlacedOrder, Quote } from '../../data/types.ts';
import { cx, money, normalizePhone } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { Button, ButtonLink, Crumbs, Icon, Lines } from '../../ui/kit.tsx';
import { lineFor, problemFor } from '../cart/CartLines.tsx';
import { CodeBox, FreeDeliveryHint, Totals } from '../cart/Summary.tsx';
import '../../styles/routes/checkout.css';
import { DETAILS, KEEP, loadDetails, type Details } from './details.ts';
import { REGION_GONE, firstErrorField, regionState, sendWithTooFastRetry, serverFieldErrors, summaryItems, totalIsUpdating, type FieldErrors } from './logic.ts';
import { useDebounced } from './useDebounced.ts';

const IDEM = 'adl:checkout-key';

/** One key per checkout attempt, kept across retries and reloads, so the same order is never placed twice. */
function idempotencyKey(): string {
  let k = sessionStorage.getItem(IDEM);
  if (!k) {
    k = crypto.randomUUID();
    sessionStorage.setItem(IDEM, k);
  }
  return k;
}

function Field({ id, label, error, hint, wide, children }: { id: string; label: string; error?: string; hint?: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={cx('field', error && 'has-err', wide && 'co-wide')}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <p className="hint">{hint}</p>}
      <p id={`${id}-err`} className="err" role={error ? 'alert' : undefined}>
        {error}
      </p>
    </div>
  );
}

/** The order summary's pieces: compact rows; a piece that changed since it was added can be fixed here. */
function SummaryLines({ lines, q }: { lines: CartLine[]; q: Quote | undefined }) {
  return (
    <ul className="sls">
      {lines.map((l) => {
        const ql = lineFor(q, l);
        const prob = problemFor(q, l);
        return (
          <li key={cart.keyOf(l)} className="sl">
            <span className="ph ph-tile r-45">
              {l.image && <img className="pack" src={l.image} alt="" loading="lazy" />}
              <b className="num">{l.qty}</b>
            </span>
            <span className="sl-t">
              <Link to={`/products/${l.slug}`}>{l.title}</Link>
              <em>
                {l.colour ? `${l.colour} · ` : ''}Size {l.size}
                {l.qty > 1 ? ` · Qty ${l.qty}` : ''}
              </em>
              {prob && (
                <span className="cl-p" role="alert" style={{ display: 'block', marginTop: 4 }}>
                  {prob.problem === 'unavailable' ? 'No longer available.' : prob.available ? `Only ${prob.available} left.` : 'Sold out.'}
                  <button type="button" onClick={() => (prob.problem === 'not_enough_stock' && prob.available ? cart.setQty(l, prob.available) : cart.remove(l))}>
                    {prob.problem === 'not_enough_stock' && prob.available ? `Change to ${prob.available}` : 'Remove'}
                  </button>
                </span>
              )}
            </span>
            <span className="num">{ql ? money(ql.lineTotalCents) : ''}</span>
          </li>
        );
      })}
    </ul>
  );
}

export default function CheckoutPage() {
  useSeo('Checkout');
  const lines = useCart();
  const cfg = useConfig();
  const code = usePromoCode();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [d, setD] = useState<Details>(loadDetails);
  const [errors, setErrors] = useState<FieldErrors>({});
  /** server messages that have no field on this form: shown in the summary only */
  const [extra, setExtra] = useState<string[]>([]);
  /** set once the order is in: the token of the order we are moving to */
  const [placedToken, setPlacedToken] = useState<string | null>(null);
  /** the number of an order already placed with this attempt's key, when the shopper changed the cart since */
  const [askNew, setAskNew] = useState<string | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const opened = useRef(Date.now());
  const honeypot = useRef<HTMLInputElement>(null);
  const areaId = d.areaId ? Number(d.areaId) : undefined;
  const phone = normalizePhone(d.phone) ?? undefined;
  // the quote follows the phone only once it is a whole number, and 400 ms after the last keystroke
  const quotePhone = useDebounced(phone, 400);
  const q = useQuote(lines, { areaId, code, phone: quotePhone });
  const updating = totalIsUpdating(q, phone, quotePhone);
  const regionGone = regionState(areaId, q.data, !updating) === 'gone';
  const areas = cfg.data?.deliveryAreas ?? [];
  const wa = cfg.data?.store.whatsappNumber?.replace(/\D/g, '');

  // a remembered area that no longer exists is cleared
  useEffect(() => {
    if (d.areaId && cfg.data && !areas.some((a) => String(a.id) === d.areaId)) setD((x) => ({ ...x, areaId: '' }));
  }, [cfg.data, areas, d.areaId]);

  const set = (k: keyof Details, v: string) => {
    setD((x) => ({ ...x, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
    setExtra([]);
  };

  // a region the shop switched off: refresh the list, so the shopper can choose another
  useEffect(() => {
    if (regionGone) void qc.invalidateQueries({ queryKey: ['config'] });
  }, [regionGone, qc]);
  // the confirmation page's code is fetched while the shopper fills the form, so the move is instant
  useEffect(() => {
    void import('../order/OrderPage.tsx');
  }, []);

  /** Shows the messages (a summary at the top lists all of them) and moves focus to the first field with one. */
  function showErrors(fields: FieldErrors, more: string[] = []) {
    setErrors(fields);
    setExtra(more);
    const first = firstErrorField(fields);
    if (first) {
      const el = document.getElementById(`co-${first}`);
      el?.focus();
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } else if (more.length) requestAnimationFrame(() => summaryRef.current?.focus());
  }

  const validate = (): boolean => {
    const e: FieldErrors = {};
    if (d.name.trim().length < 2) e.name = 'Enter your name.';
    if (!normalizePhone(d.phone)) e.phone = 'Enter a mobile number, for example 70 123 456.';
    if (d.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) e.email = 'Check your email, or leave it empty.';
    if (!d.areaId) e.areaId = areas.length ? 'Choose your region.' : 'Delivery regions are not set up yet.';
    else if (regionGone) e.areaId = REGION_GONE;
    if (d.street.trim().length < 2) e.street = 'Enter your street.';
    if (!d.building.trim()) e.building = 'Enter your building.';
    if (!d.floor.trim()) e.floor = 'Enter your floor.';
    if (d.referencePoint.trim().length < 2) e.referencePoint = 'Enter a reference point near you.';
    showErrors(e);
    return !firstErrorField(e);
  };

  const blocked = !!q.data?.problems.length;
  const codeRejected = !!code && q.data?.code.status === 'rejected';

  async function submit() {
    if (busy) return; // a second tap while placing does nothing
    setNotice(null);
    setAskNew(null);
    // never send a total that may be out of date: the button is locked while it updates
    if (!validate() || !q.data || blocked || updating) return;
    setBusy(true);
    try {
      localStorage.setItem(DETAILS, JSON.stringify(Object.fromEntries(KEEP.map((k) => [k, d[k].trim()]))));
      const key = idempotencyKey();
      const total = q.data.totalCents;
      const order = await sendWithTooFastRetry(() =>
        api.post<PlacedOrder>(
          '/orders',
          {
            name: d.name.trim(),
            phone: d.phone.trim(),
            email: d.email.trim() || undefined,
            areaId,
            street: d.street.trim(),
            building: d.building.trim(),
            floor: d.floor.trim(),
            referencePoint: d.referencePoint.trim(),
            note: d.note.trim() || undefined,
            items: lines.map((l) => ({ productId: l.productId, colourId: l.colourId, sizeId: l.sizeId, qty: l.qty })),
            code: code && !codeRejected ? code : undefined,
            expectedTotalCents: total,
            website: honeypot.current?.value || undefined,
            // measured when each request is sent, so the automatic retry after "too fast" carries the real time
            fillMs: Date.now() - opened.current,
          },
          { 'Idempotency-Key': key },
        ),
      );
      sessionStorage.removeItem(IDEM);
      // "Placing your order…" stays on screen until the order page is there; only then is the cart emptied
      setPlacedToken(order.trackingToken);
      void navigate(`/order/${order.trackingToken}?placed=1`, { replace: true });
      cart.clear();
      promoCode.set('');
      qc.removeQueries({ queryKey: ['quote'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
    } catch (err) {
      let toTop = true;
      if (err instanceof ApiError) {
        if (err.code === 'validation_failed') {
          const { fields, extra: more } = serverFieldErrors(err.details);
          if (firstErrorField(fields) || more.length) {
            showErrors(fields, more);
            toTop = false;
          } else setNotice(errorText(err));
        } else if (err.code === 'idempotency_mismatch') {
          // the first attempt did go through: ask before placing this one as another order
          sessionStorage.removeItem(IDEM);
          setAskNew(String((err.details as { number?: string } | undefined)?.number ?? ''));
        } else if (err.code === 'bad_area') {
          await cfg.refetch();
          showErrors({ areaId: REGION_GONE });
          setD((x) => ({ ...x, areaId: '' }));
          toTop = false;
        } else if (err.code === 'sold_out' || err.code === 'unavailable' || err.code === 'price_changed') {
          // the server knows better: refresh the summary so the shopper sees exactly what changed
          await q.refetch();
          setNotice(err.code === 'price_changed' ? 'Prices changed since you opened checkout. Check the new total, then place your order.' : err.message);
          sessionStorage.removeItem(IDEM);
        } else if (err.code === 'code_rejected' || err.code === 'code_not_found') {
          await q.refetch();
          setNotice(err.message);
        } else setNotice(errorText(err));
      } else setNotice(errorText(err));
      if (toTop) window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  }
  const place = (e: React.FormEvent) => {
    e.preventDefault();
    void submit();
  };

  if (placedToken)
    return (
      <div className="wrap empty empty-page" role="status">
        <p className="eyebrow">Checkout</p>
        <h1 className="d2">
          Placing your <em>order…</em>
        </h1>
        <p className="muted">
          One moment. <Link to={`/order/${placedToken}?placed=1`}>Open your order</Link> if this takes long.
        </p>
      </div>
    );
  if (!lines.length)
    return (
      <div className="wrap empty empty-page">
        <p className="eyebrow">Checkout</p>
        <h1 className="d2">
          Your cart is <em>empty</em>
        </h1>
        <p className="muted">Add a piece first, then come back to check out.</p>
        <ButtonLink to="/">
          Start shopping <Icon name="arrow" className="arr" />
        </ButtonLink>
      </div>
    );

  const total = q.data?.totalCents;
  const placeLabel = blocked ? 'Fix the items in your order' : updating ? 'Updating total…' : `Place order${total !== undefined ? ` · ${money(total)}` : ''}`;
  const locked = blocked || !q.data || updating || regionGone;
  const summary = summaryItems(errors, extra);
  const input = (k: keyof Details) => ({ id: `co-${k}`, value: d[k], 'aria-invalid': !!errors[k], 'aria-describedby': `co-${k}-err`, className: 'input' });
  return (
    <div className="wrap co">
      <Crumbs items={[{ label: 'Checkout' }]} />
      <h1 className="d2 co-h" data-rv="lines">
        <Lines
          lines={[
            <>
              Check<em>out</em>
            </>,
          ]}
        />
      </h1>
      <ol className="co-steps" aria-label="Steps">
        {['Your details', 'Delivery', 'Cash on delivery'].map((s, i) => (
          <li key={s} className={cx(i <= step && 'on')}>
            {s}
          </li>
        ))}
      </ol>
      {notice && (
        <div className="notice" role="alert">
          {notice}
        </div>
      )}
      {askNew && (
        <div className="notice" role="alert">
          <p>Your first order went through{askNew ? ` (${askNew})` : ''}. Place this as a new order?</p>
          <p style={{ display: 'flex', gap: 10, marginTop: 10 }}>
            <Button size="sm" onClick={() => void submit()} loading={busy}>
              Place as a new order
            </Button>
            <Button size="sm" variant="outline" onClick={() => setAskNew(null)}>
              No, keep the first
            </Button>
          </p>
        </div>
      )}
      {summary.length > 0 && (
        <div className="notice" role="alert" tabIndex={-1} ref={summaryRef} id="co-summary">
          <p>Please check {summary.length === 1 ? 'this' : 'these'} before placing your order:</p>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {summary.map((it) => (
              <li key={it.text}>
                {it.key ? (
                  <a
                    href={`#co-${it.key}`}
                    onClick={(e) => {
                      e.preventDefault();
                      document.getElementById(`co-${it.key}`)?.focus();
                    }}
                  >
                    {it.text}
                  </a>
                ) : (
                  it.text
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <form
        id="checkout"
        className="co-in"
        onSubmit={place}
        noValidate
        onFocus={(e) => {
          const sec = (e.target as HTMLElement).closest('[data-step]');
          if (sec) setStep(Number(sec.getAttribute('data-step')));
        }}
      >
        <div className="co-form">
          <section className="co-sec" aria-labelledby="h-you" data-step="0">
            <h2 className="co-st" id="h-you">
              <span className="num">01</span>Who is it for?
            </h2>
            <div className="co-grid">
              <Field id="co-name" label="Full name" error={errors.name}>
                <input {...input('name')} autoComplete="name" placeholder="First and last name" onChange={(e) => set('name', e.target.value)} maxLength={120} />
              </Field>
              <Field id="co-phone" label="Mobile number" error={errors.phone} hint="We call or WhatsApp you to confirm.">
                <input {...input('phone')} type="tel" inputMode="tel" autoComplete="tel" placeholder="70 123 456" onChange={(e) => set('phone', e.target.value)} maxLength={30} />
              </Field>
              <Field id="co-email" label="Email (optional)" error={errors.email} hint="For promo codes and offers. No spam; unsubscribe any time." wide>
                <input {...input('email')} type="email" inputMode="email" autoComplete="email" placeholder="you@example.com" onChange={(e) => set('email', e.target.value)} maxLength={190} />
              </Field>
            </div>
          </section>
          <section className="co-sec" aria-labelledby="h-where" data-step="1">
            <h2 className="co-st" id="h-where">
              <span className="num">02</span>Where should it go?
            </h2>
            <div className="co-grid">
              <Field id="co-areaId" label="Region" error={errors.areaId ?? (regionGone ? REGION_GONE : undefined)} hint={cfg.data && !areas.length ? undefined : 'The delivery fee depends on your region.'} wide>
                <select id="co-areaId" className="select" value={d.areaId} onChange={(e) => set('areaId', e.target.value)} aria-invalid={!!errors.areaId || regionGone} aria-describedby="co-areaId-err" disabled={!!cfg.data && !areas.length}>
                  <option value="">{cfg.data && !areas.length ? 'No delivery regions yet' : 'Choose your region'}</option>
                  {areas.map((a) => (
                    <option key={a.id} value={String(a.id)}>
                      {a.name} · {a.fee_cents ? `${money(a.fee_cents)} delivery` : 'free delivery'}
                    </option>
                  ))}
                </select>
              </Field>
              {cfg.data && !areas.length && (
                <p className="hint co-wide">
                  We are setting up delivery regions.{' '}
                  {wa ? (
                    <>
                      To order now,{' '}
                      <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className="ul" style={{ backgroundSize: '100% 1px' }}>
                        message us on WhatsApp
                      </a>
                      .
                    </>
                  ) : (
                    'Please check back soon.'
                  )}
                </p>
              )}
              {(
                [
                  ['street', 'Street', 'address-line1', 150, 'e.g. Riad El Solh Street'],
                  ['building', 'Building', 'address-line2', 100, 'Name or number'],
                  ['floor', 'Floor', 'off', 30, 'e.g. 3 or Ground'],
                  ['referencePoint', 'Reference point', 'off', 150, 'A landmark near you'],
                ] as const
              ).map(([k, label, auto, max, ph]) => (
                <Field key={k} id={`co-${k}`} label={label} error={errors[k]}>
                  <input {...input(k)} autoComplete={auto} placeholder={ph} onChange={(e) => set(k, e.target.value)} maxLength={max} />
                </Field>
              ))}
              <Field id="co-note" label="Note for the courier (optional)" wide>
                <input {...input('note')} placeholder="e.g. call when you arrive" onChange={(e) => set('note', e.target.value)} maxLength={500} />
              </Field>
            </div>
            {/* honeypot: hidden from people, bots fill it */}
            <div aria-hidden className="hp">
              <label htmlFor="co-website">Website</label>
              <input id="co-website" ref={honeypot} tabIndex={-1} autoComplete="off" />
            </div>
          </section>
          <section className="co-sec" aria-labelledby="h-pay" data-step="2">
            <h2 className="co-st" id="h-pay">
              <span className="num">03</span>How you pay
            </h2>
            <div className="co-pay">
              <Icon name="cash" />
              <div>
                <p className="d4">Cash on delivery</p>
                <p className="muted">Pay the courier when your order arrives. Nothing to pay now.</p>
              </div>
              <span className="tag">Selected</span>
            </div>
          </section>
        </div>

        <aside className="co-sum" aria-labelledby="h-sum">
          <div className="co-card">
            <h2 className="d4" id="h-sum">
              Your order <span className="sup num">{cartCount(lines)}</span>
            </h2>
            <SummaryLines lines={lines} q={q.data} />
            <CodeBox q={q.data} loading={q.isFetching} phoneKnown={!!phone} />
            <FreeDeliveryHint q={q.data} />
            <Totals q={q.data} loading={q.isFetching} showDelivery={!!areaId && !regionGone} deliveryHint={regionGone ? 'Choose another region' : 'Choose your region'} />
            {q.error && (
              <p className="err" style={{ display: 'block' }} role="alert">
                {errorText(q.error)}
              </p>
            )}
            <Button type="submit" size="lg" block loading={busy} disabled={locked}>
              {placeLabel} {!locked && !busy && <Icon name="arrow" className="arr" />}
            </Button>
            <p className="drw-note">
              <Icon name="check" /> No account needed · exchanges are easy
            </p>
            {hasPage(cfg.data, 'terms') && (
              <p className="co-terms">
                By placing your order you agree to our <Link to="/pages/terms">terms</Link>.
              </p>
            )}
          </div>
        </aside>
      </form>

      {/* phones: the total and the button always in reach */}
      <div className="co-bar">
        <Button type="submit" form="checkout" size="lg" block loading={busy} disabled={locked}>
          {placeLabel}
        </Button>
      </div>
    </div>
  );
}
