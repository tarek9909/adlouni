import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError, api, errorText } from '../../data/api.ts';
import { cart, cartCount, useCart } from '../../data/cart.ts';
import { promoCode, usePromoCode } from '../../data/code.ts';
import { useConfig, useQuote } from '../../data/queries.ts';
import type { PlacedOrder } from '../../data/types.ts';
import { cx, money, normalizePhone } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { Dropdown } from '../../ui/Dropdown.tsx';
import { Button, ButtonLink, Container, Icon } from '../../ui/kit.tsx';
import { CartLines } from '../cart/CartLines.tsx';
import { CodeBox, Totals } from '../cart/Summary.tsx';

const DETAILS = 'adl:details';
const IDEM = 'adl:checkout-key';

interface Details {
  name: string;
  phone: string;
  email: string;
  /** the region: a delivery area, which sets the fee */
  areaId: string;
  street: string;
  building: string;
  floor: string;
  referencePoint: string;
  note: string;
}

const EMPTY: Details = { name: '', phone: '', email: '', areaId: '', street: '', building: '', floor: '', referencePoint: '', note: '' };
/** remembered between visits (a single `address` saved before the address had parts is dropped) */
const KEEP = ['name', 'phone', 'email', 'areaId', 'street', 'building', 'floor', 'referencePoint'] as const;

function loadDetails(): Details {
  try {
    const saved = JSON.parse(localStorage.getItem(DETAILS) ?? '{}') as Partial<Details>;
    const d = { ...EMPTY };
    for (const k of KEEP) if (typeof saved[k] === 'string') d[k] = saved[k];
    return d;
  } catch {
    return { ...EMPTY };
  }
}

/** One key per checkout attempt, kept across retries and reloads, so the same order is never placed twice. */
function idempotencyKey(): string {
  let k = sessionStorage.getItem(IDEM);
  if (!k) {
    k = crypto.randomUUID();
    sessionStorage.setItem(IDEM, k);
  }
  return k;
}

const field = 'h-12 w-full rounded-[2px] border bg-paper px-3.5 outline-none transition-colors focus:border-ink';

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-err`} className="text-[13px] text-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[12px] text-ink-3">{hint}</p>
      ) : null}
    </div>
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
  const [errors, setErrors] = useState<Partial<Record<keyof Details | 'form', string>>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const opened = useRef(Date.now());
  const honeypot = useRef<HTMLInputElement>(null);
  const areaId = d.areaId ? Number(d.areaId) : undefined;
  const phone = normalizePhone(d.phone) ?? undefined;
  const q = useQuote(lines, { areaId, code, phone });
  const areas = cfg.data?.deliveryAreas ?? [];
  const wa = cfg.data?.store.whatsappNumber?.replace(/\D/g, '');

  // a remembered area that no longer exists is cleared
  useEffect(() => {
    if (d.areaId && cfg.data && !areas.some((a) => String(a.id) === d.areaId)) setD((x) => ({ ...x, areaId: '' }));
  }, [cfg.data, areas, d.areaId]);

  const set = (k: keyof Details, v: string) => {
    setD((x) => ({ ...x, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined, form: undefined }));
  };

  const validate = (): boolean => {
    const e: typeof errors = {};
    if (d.name.trim().length < 2) e.name = 'Enter your name.';
    if (!normalizePhone(d.phone)) e.phone = 'Enter a mobile number, for example 70 123 456.';
    if (d.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) e.email = 'Check your email, or leave it empty.';
    if (!d.areaId) e.areaId = areas.length ? 'Choose your region.' : 'Delivery regions are not set up yet.';
    if (d.street.trim().length < 2) e.street = 'Enter your street.';
    if (!d.building.trim()) e.building = 'Enter your building.';
    if (!d.floor.trim()) e.floor = 'Enter your floor.';
    if (d.referencePoint.trim().length < 2) e.referencePoint = 'Enter a reference point near you.';
    setErrors(e);
    const first = Object.keys(e)[0];
    if (first) document.getElementById(`co-${first}`)?.focus();
    return !first;
  };

  const blocked = !!q.data?.problems.length;
  const codeRejected = !!code && q.data?.code.status === 'rejected';

  async function place(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return; // a second tap while placing does nothing
    setNotice(null);
    if (!validate() || !q.data || blocked) return;
    setBusy(true);
    try {
      localStorage.setItem(DETAILS, JSON.stringify(Object.fromEntries(KEEP.map((k) => [k, d[k].trim()]))));
      const order = await api.post<PlacedOrder>(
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
          expectedTotalCents: q.data.totalCents,
          website: honeypot.current?.value || undefined,
          fillMs: Date.now() - opened.current,
        },
        { 'Idempotency-Key': idempotencyKey() },
      );
      sessionStorage.removeItem(IDEM);
      cart.clear();
      promoCode.set('');
      qc.removeQueries({ queryKey: ['quote'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
      navigate(`/order/${order.trackingToken}?placed=1`, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'validation_failed' && Array.isArray(err.details)) {
          const fe: typeof errors = {};
          for (const i of err.details as { path: string; message: string }[]) {
            const k = i.path.split('.')[0] as keyof Details;
            if (k in d) fe[k] = i.path === 'phone' ? 'Enter a valid mobile number.' : i.message;
          }
          setErrors(fe);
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
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  }

  const freeFrom = cfg.data?.freeDeliveryThresholdCents;
  const toFree = useMemo(() => (freeFrom && q.data ? freeFrom - (q.data.subtotalCents - q.data.orderOfferCents) : null), [freeFrom, q.data]);

  if (!lines.length)
    return (
      <Container className="flex flex-col items-center gap-4 py-24 text-center">
        <p className="font-display text-3xl">Your cart is empty</p>
        <p className="text-ink-2">Add something you love, then check out here.</p>
        <ButtonLink to="/" className="mt-4">
          Start shopping
        </ButtonLink>
      </Container>
    );

  const total = q.data?.totalCents;
  return (
    <Container className="pt-8 pb-28 sm:pt-12 lg:pb-12">
      <h1 className="font-display text-3xl font-medium tracking-tight sm:text-4xl">Checkout</h1>
      <p className="mt-2 text-ink-2">
        No account needed. You pay cash when your order arrives. <Link to="/pages/delivery" className="underline underline-offset-4">Delivery info</Link>
      </p>
      {notice && (
        <div className="mt-6 border-l-2 border-danger bg-danger-soft px-4 py-3 text-[15px]" role="alert">
          {notice}
        </div>
      )}
      <form id="checkout" onSubmit={place} noValidate className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-14">
        <div className="flex flex-col gap-8">
          <section aria-labelledby="h-you" className="flex flex-col gap-4">
            <h2 id="h-you" className="text-[13px] font-semibold tracking-widest uppercase">
              1. Your details
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="co-name" label="Full name" error={errors.name}>
                <input id="co-name" autoComplete="name" value={d.name} onChange={(e) => set('name', e.target.value)} maxLength={120} className={cx(field, errors.name ? 'border-danger' : 'border-line')} aria-invalid={!!errors.name} aria-describedby={errors.name ? 'co-name-err' : undefined} />
              </Field>
              <Field id="co-phone" label="Mobile number" error={errors.phone} hint="We call or WhatsApp you to confirm.">
                <input id="co-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="70 123 456" value={d.phone} onChange={(e) => set('phone', e.target.value)} maxLength={30} className={cx(field, errors.phone ? 'border-danger' : 'border-line')} aria-invalid={!!errors.phone} aria-describedby={errors.phone ? 'co-phone-err' : undefined} />
              </Field>
              <Field id="co-email" label="Email (optional)" error={errors.email} hint="For promo codes and offers. No spam; unsubscribe any time.">
                <input id="co-email" type="email" inputMode="email" autoComplete="email" placeholder="you@example.com" value={d.email} onChange={(e) => set('email', e.target.value)} maxLength={190} className={cx(field, errors.email ? 'border-danger' : 'border-line')} aria-invalid={!!errors.email} aria-describedby={errors.email ? 'co-email-err' : undefined} />
              </Field>
            </div>
          </section>
          <section aria-labelledby="h-where" className="flex flex-col gap-4">
            <h2 id="h-where" className="text-[13px] font-semibold tracking-widest uppercase">
              2. Delivery
            </h2>
            <Field id="co-areaId" label="Region" error={errors.areaId} hint={cfg.data && !areas.length ? undefined : 'The delivery fee depends on your region.'}>
              <Dropdown
                id="co-areaId"
                value={d.areaId}
                onChange={(v) => set('areaId', v)}
                placeholder={cfg.data && !areas.length ? 'No delivery regions yet' : 'Choose your region'}
                options={areas.map((a) => {
                  const fee = a.fee_cents ? money(a.fee_cents) : 'Free delivery';
                  return {
                    value: String(a.id),
                    text: `${a.name} ${fee}`,
                    label: (
                      <span className="flex w-full items-baseline justify-between gap-4">
                        <span>{a.name}</span>
                        <span className="text-ink-2 tabular">{fee}</span>
                      </span>
                    ),
                  };
                })}
                empty={
                  wa ? (
                    <>
                      We are setting up delivery regions. To order now,{' '}
                      <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className="text-ink underline underline-offset-4">
                        message us on WhatsApp
                      </a>
                      .
                    </>
                  ) : (
                    'We are setting up delivery regions. Please check back soon.'
                  )
                }
                className={cx('h-12', errors.areaId ? 'border-danger' : 'border-line')}
                invalid={!!errors.areaId}
                aria-describedby={errors.areaId ? 'co-areaId-err' : undefined}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              {(
                [
                  ['street', 'Street', 'address-line1', 150, 'e.g. Riad El Solh Street'],
                  ['building', 'Building', 'address-line2', 100, 'Name or number'],
                  ['floor', 'Floor', 'off', 30, 'e.g. 3 or Ground'],
                  ['referencePoint', 'Reference point', 'off', 150, 'A landmark near you'],
                ] as const
              ).map(([k, label, auto, max, ph]) => (
                <Field key={k} id={`co-${k}`} label={label} error={errors[k]}>
                  <input id={`co-${k}`} autoComplete={auto} placeholder={ph} value={d[k]} onChange={(e) => set(k, e.target.value)} maxLength={max} className={cx(field, errors[k] ? 'border-danger' : 'border-line')} aria-invalid={!!errors[k]} aria-describedby={errors[k] ? `co-${k}-err` : undefined} />
                </Field>
              ))}
            </div>
            <Field id="co-note" label="Note for the courier (optional)">
              <input id="co-note" value={d.note} onChange={(e) => set('note', e.target.value)} maxLength={500} className={cx(field, 'border-line')} placeholder="e.g. call when you arrive" />
            </Field>
            {/* honeypot: hidden from people, bots fill it */}
            <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
              <label htmlFor="co-website">Website</label>
              <input id="co-website" ref={honeypot} tabIndex={-1} autoComplete="off" />
            </div>
          </section>
          <section aria-labelledby="h-pay" className="flex flex-col gap-3">
            <h2 id="h-pay" className="text-[13px] font-semibold tracking-widest uppercase">
              3. Payment
            </h2>
            <div className="flex items-center gap-3 border border-ink px-4 py-4">
              <span className="flex size-5 items-center justify-center rounded-full border-2 border-ink">
                <span className="size-2.5 rounded-full bg-ink" />
              </span>
              <div>
                <p className="font-medium">Cash on delivery</p>
                <p className="text-[13px] text-ink-2">Pay the courier when your order arrives.</p>
              </div>
            </div>
          </section>
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start" aria-labelledby="h-sum">
          <div className="border border-line bg-soft/60 p-5 sm:p-6">
            <h2 id="h-sum" className="flex items-baseline justify-between font-display text-xl font-medium">
              Order summary <span className="text-sm font-normal text-ink-2">{cartCount(lines)} {cartCount(lines) === 1 ? 'item' : 'items'}</span>
            </h2>
            <div className="mt-2 max-h-[45vh] overflow-y-auto lg:max-h-[38vh]">
              <CartLines lines={lines} q={q.data} compact />
            </div>
            <div className="mt-4 space-y-4 border-t border-line pt-4">
              <CodeBox q={q.data} loading={q.isFetching} />
              {toFree !== null && toFree > 0 && (
                <p className="flex items-center gap-2 text-[13px] text-ink-2">
                  <Icon name="truck" className="size-4" /> Add {money(toFree)} more for free delivery.
                </p>
              )}
              <Totals q={q.data} loading={q.isFetching} showDelivery={!!areaId} deliveryHint="Choose your region" />
              {q.error && <p className="text-[13px] text-danger" role="alert">{errorText(q.error)}</p>}
              {/* laptops only: phones and tablets use the sticky bar */}
              <div className="hidden lg:block">
                <Button type="submit" size="lg" className="w-full" loading={busy} disabled={blocked || !q.data}>
                  {blocked ? 'Fix the items above' : `Place order${total !== undefined ? ` · ${money(total)}` : ''}`}
                </Button>
              </div>
              <p className="text-center text-[12px] text-ink-3">
                By placing your order you agree to our <Link to="/pages/terms" className="underline">terms</Link>.
              </p>
            </div>
          </div>
        </aside>
      </form>

      {/* phone and tablet: total and the button always in reach */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-paper/95 px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
        <Button type="submit" form="checkout" size="lg" className="w-full" loading={busy} disabled={blocked || !q.data}>
          {blocked ? 'Fix the items in your cart' : `Place order${total !== undefined ? ` · ${money(total)}` : ''}`}
        </Button>
      </div>
    </Container>
  );
}
