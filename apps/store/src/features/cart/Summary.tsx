import { useState } from 'react';
import { promoCode, usePromoCode } from '../../data/code.ts';
import type { Quote } from '../../data/types.ts';
import { cx, money } from '../../lib/format.ts';
import { Spinner } from '../../ui/kit.tsx';

/** Totals from the server quote (used in the cart and at checkout). */
export function Totals({ q, loading, showDelivery, deliveryHint = 'By region, at checkout', totalLabel = 'Total' }: { q: Quote | undefined; loading?: boolean; showDelivery: boolean; deliveryHint?: string; totalLabel?: string }) {
  if (!q) return <div style={{ minHeight: 120 }} />;
  const codeOff = q.code.status === 'applied' ? q.code.discountCents : 0;
  return (
    <div style={{ opacity: loading ? 0.6 : 1, transition: 'opacity 0.2s' }} aria-live="polite">
      <dl className="tot">
        <div>
          <dt>Subtotal</dt>
          <dd className="num">{money(q.subtotalCents)}</dd>
        </div>
        {q.orderOfferCents > 0 && (
          <div className="is-off">
            <dt>Order offer</dt>
            <dd className="num">−{money(q.orderOfferCents)}</dd>
          </div>
        )}
        {codeOff > 0 && (
          <div className="is-off">
            <dt>Promo code</dt>
            <dd className="num">−{money(codeOff)}</dd>
          </div>
        )}
        <div>
          <dt>Delivery</dt>
          <dd className="num">{showDelivery ? (q.deliveryFeeCents ? money(q.deliveryFeeCents) : 'Free') : deliveryHint}</dd>
        </div>
        <div className="tot-sum">
          <dt>{totalLabel}</dt>
          <dd className="num">{money(q.totalCents)}</dd>
        </div>
      </dl>
      {/* sale prices are already in the subtotal: shown as a note, never subtracted twice */}
      {q.promoSavingsCents > 0 && <p className="tot-note">Includes {money(q.promoSavingsCents)} sale savings</p>}
    </div>
  );
}

/** The promo code box. Not a <form>: at checkout it sits inside the order form. */
export function CodeBox({ q, loading }: { q: Quote | undefined; loading?: boolean }) {
  const code = usePromoCode();
  const [text, setText] = useState(code);
  const [open, setOpen] = useState(!!code);
  const status = q?.code.status;
  const checking = !!code && !!loading;
  const apply = () => {
    if (text.trim()) promoCode.set(text);
  };
  if (!open)
    return (
      <button type="button" className="code-toggle" onClick={() => setOpen(true)}>
        Have a promo code?
      </button>
    );
  return (
    <div className={cx('code', code && status === 'rejected' && 'is-bad')}>
      <label className="sr" htmlFor="promo">
        Promo code
      </label>
      <input
        id="promo"
        className="input"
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
      />
      {code && code === text.trim() ? (
        <button
          type="button"
          className="btn btn-out btn-sm"
          onClick={() => {
            promoCode.set('');
            setText('');
          }}
        >
          Remove
        </button>
      ) : (
        <button type="button" className="btn btn-out btn-sm" onClick={apply} disabled={!text.trim()}>
          {checking ? <Spinner /> : null}Apply
        </button>
      )}
      <div style={{ gridColumn: '1 / -1' }} aria-live="polite">
        {checking && <p className="hint">Checking code…</p>}
        {code && !checking && status === 'applied' && <p className="code-ok">Code {code} applied.</p>}
        {code && !checking && q?.code.status === 'rejected' && (
          <p className="code-msg" role="alert">
            {q.code.message}
          </p>
        )}
      </div>
    </div>
  );
}
