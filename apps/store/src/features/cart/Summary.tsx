import { useId, useRef, useState } from 'react';
import { promoCode, usePromoCode } from '../../data/code.ts';
import type { Quote } from '../../data/types.ts';
import { cx, money } from '../../lib/format.ts';
import { Icon, Spinner } from '../../ui/kit.tsx';
import { codeNote } from './logic.ts';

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

/** "Add $X more for free delivery": the server's number, on the same base as the delivery fee (never worked out here). */
export function FreeDeliveryHint({ q }: { q: Quote | undefined }) {
  const left = q?.freeDeliveryRemainingCents;
  if (!left || left <= 0) return null;
  return (
    <p className="co-free">
      <Icon name="truck" /> Add {money(left)} more for free delivery.
    </p>
  );
}

/**
 * The promo code box, always visible. Not a <form>: at checkout it sits inside the order form.
 * `phoneKnown`: the shopper's number is part of the quote (a code tied to a phone can be judged).
 */
export function CodeBox({ q, loading, phoneKnown = true }: { q: Quote | undefined; loading?: boolean; phoneKnown?: boolean }) {
  const code = usePromoCode();
  const [text, setText] = useState(code);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const checking = !!code && !!loading;
  const note = code && !checking ? codeNote(q, phoneKnown) : null;
  const apply = () => {
    if (text.trim()) promoCode.set(text);
  };
  return (
    <div className={cx('code', note?.tone === 'bad' && 'is-bad')}>
      <label className="sr" htmlFor={id}>
        Promo code
      </label>
      <input
        id={id}
        ref={input}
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
        aria-invalid={note?.tone === 'bad' || undefined}
      />
      {code && code === text.trim() ? (
        <button
          type="button"
          className="btn btn-out btn-sm"
          onClick={() => {
            promoCode.set('');
            setText('');
            // the button turns into a disabled Apply: keep focus in the field instead of losing it
            input.current?.focus();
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
        {code && !checking && note?.tone === 'ok' && <p className="code-ok">Code {code} applied.</p>}
        {note?.tone === 'bad' && (
          <p className="code-msg" role="alert">
            {note.text}
          </p>
        )}
        {note?.tone === 'neutral' && <p className="hint">{note.text}</p>}
      </div>
    </div>
  );
}
