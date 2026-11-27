import { useState } from 'react';
import { promoCode, usePromoCode } from '../../data/code.ts';
import type { Quote } from '../../data/types.ts';
import { cx, money } from '../../lib/format.ts';
import { Spinner } from '../../ui/kit.tsx';

/** Totals from the server quote, and the promo code box (used in the cart and at checkout). */
export function Totals({ q, loading, showDelivery, deliveryHint = 'Chosen at checkout' }: { q: Quote | undefined; loading?: boolean; showDelivery: boolean; deliveryHint?: string }) {
  if (!q) return <div className="h-24" />;
  const codeOff = q.code.status === 'applied' ? q.code.discountCents : 0;
  return (
    <div className={cx('space-y-2 text-[15px] transition-opacity', loading && 'opacity-60')} aria-live="polite">
      <dl className="space-y-2">
        <div className="flex justify-between">
          <dt className="text-ink-2">Subtotal</dt>
          <dd className="tabular">{money(q.subtotalCents)}</dd>
        </div>
        {q.orderOfferCents > 0 && (
          <div className="flex justify-between text-accent">
            <dt>Order offer</dt>
            <dd className="tabular">−{money(q.orderOfferCents)}</dd>
          </div>
        )}
        {codeOff > 0 && (
          <div className="flex justify-between text-accent">
            <dt>Promo code</dt>
            <dd className="tabular">−{money(codeOff)}</dd>
          </div>
        )}
        <div className="flex justify-between">
          <dt className="text-ink-2">Delivery</dt>
          <dd className="tabular">{showDelivery ? (q.deliveryFeeCents ? money(q.deliveryFeeCents) : 'Free') : deliveryHint}</dd>
        </div>
        <div className="flex justify-between border-t border-line pt-3 text-lg font-medium">
          <dt>Total</dt>
          <dd className="tabular">{money(q.totalCents)}</dd>
        </div>
      </dl>
      {/* sale prices are already in the subtotal: shown as a note, never subtracted twice */}
      {q.promoSavingsCents > 0 && <p className="text-[13px] font-medium text-accent">Includes {money(q.promoSavingsCents)} sale savings</p>}
      <p className="text-[13px] text-ink-2">Pay cash when your order arrives.</p>
    </div>
  );
}

export function CodeBox({ q, loading }: { q: Quote | undefined; loading?: boolean }) {
  const code = usePromoCode();
  const [text, setText] = useState(code);
  const [open, setOpen] = useState(!!code);
  const status = q?.code.status;
  const checking = !!code && !!loading;
  // Not a <form>: at checkout this box sits inside the order form, and a nested form would
  // submit the order form too (validation jumps the page) instead of just applying the code.
  const apply = () => {
    if (text.trim()) promoCode.set(text);
  };
  if (!open)
    return (
      <button type="button" className="text-[14px] underline underline-offset-4" onClick={() => setOpen(true)}>
        Have a promo code?
      </button>
    );
  return (
    <div>
      <div className="flex gap-2">
        <label className="sr-only" htmlFor="promo">
          Promo code
        </label>
        <input
          id="promo"
          value={text}
          onChange={(e) => setText(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault(); // Enter applies the code; it must not place the order
              apply();
            }
          }}
          enterKeyHint="go"
          placeholder="Promo code"
          autoCapitalize="characters"
          autoComplete="off"
          maxLength={40}
          className="h-12 min-w-0 flex-1 rounded-[2px] border border-line px-3 uppercase outline-none placeholder:normal-case focus:border-ink"
        />
        {code && code === text.trim() ? (
          <button
            type="button"
            className="h-12 shrink-0 border border-line px-4 text-[13px] font-medium tracking-wide uppercase hover:border-ink"
            onClick={() => {
              promoCode.set('');
              setText('');
            }}
          >
            Remove
          </button>
        ) : (
          <button type="button" onClick={apply} disabled={!text.trim()} className="flex h-12 shrink-0 items-center gap-2 bg-ink px-5 text-[13px] font-medium tracking-wide text-cream uppercase disabled:opacity-40">
            {checking ? <Spinner /> : null}Apply
          </button>
        )}
      </div>
      <div aria-live="polite">
      {checking && <p className="mt-2 text-[13px] text-ink-2">Checking code…</p>}
      {code && !checking && status === 'applied' && <p className="mt-2 text-[13px] text-ok">Code {code} applied.</p>}
      {code && !checking && q?.code.status === 'rejected' && (
        <p className="mt-2 text-[13px] text-danger" role="alert">
          {q.code.message}
        </p>
      )}
      </div>
    </div>
  );
}
