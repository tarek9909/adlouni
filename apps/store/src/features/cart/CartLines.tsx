import { useRef } from 'react';
import { Link } from 'react-router';
import { cart, type CartLine } from '../../data/cart.ts';
import { useConfig } from '../../data/queries.ts';
import type { Quote } from '../../data/types.ts';
import { Icon, Price } from '../../ui/kit.tsx';
import { focusIndexAfterRemove, stockLimit } from './logic.ts';

export function problemFor(q: Quote | undefined, l: Pick<CartLine, 'productId' | 'colourId' | 'sizeId'>) {
  return q?.problems.find((p) => p.productId === l.productId && p.colourId === l.colourId && p.sizeId === l.sizeId);
}
export const lineFor = (q: Quote | undefined, l: Pick<CartLine, 'productId' | 'colourId' | 'sizeId'>) => q?.lines.find((x) => x.productId === l.productId && x.colourId === l.colourId && x.sizeId === l.sizeId);

/** The cart's pieces with quantity steppers; prices come from the server quote. */
export function CartLines({ lines, q, onNavigate }: { lines: CartLine[]; q: Quote | undefined; onNavigate?: () => void }) {
  const cfg = useConfig();
  const list = useRef<HTMLUListElement>(null);
  const hexOf = (name: string) => (name ? cfg.data?.colours.find((c) => c.name === name)?.hex : undefined);

  // The button that was pressed disappears with its line: focus goes to the line that took its
  // place (its title), else to the drawer's title, so a keyboard user is never dropped on the page.
  function remove(l: CartLine, index: number) {
    const frame = list.current?.closest('.drw');
    const target = focusIndexAfterRemove(lines.length, index);
    cart.remove(l);
    requestAnimationFrame(() => {
      const next = target >= 0 ? list.current?.querySelectorAll<HTMLElement>('.cl')[target]?.querySelector<HTMLElement>('.cl-t') : undefined;
      (next ?? frame?.querySelector<HTMLElement>('[data-cart-title]'))?.focus();
    });
  }

  return (
    <ul className="cls" ref={list}>
      {lines.map((l, i) => {
        const ql = lineFor(q, l);
        const prob = problemFor(q, l);
        const limit = stockLimit(ql, l.qty);
        const hex = hexOf(l.colour);
        return (
          <li key={cart.keyOf(l)} className="cl">
            {/* the photo repeats the title link beside it: hidden from screen readers and the Tab order */}
            <Link className="ph ph-tile r-45" to={`/products/${l.slug}`} onClick={onNavigate} aria-hidden tabIndex={-1}>
              {l.image && <img className="pack" src={l.image} alt="" loading="lazy" />}
            </Link>
            <div className="cl-b">
              <div className="cl-h">
                <Link className="cl-t" to={`/products/${l.slug}`} onClick={onNavigate}>
                  {l.title}
                </Link>
                {ql ? <Price cents={ql.lineTotalCents} was={ql.originalUnitPriceCents > ql.unitPriceCents ? ql.originalUnitPriceCents * ql.qty : null} /> : null}
              </div>
              <p className="muted cl-v">
                {hex && <i className="sw-s" style={{ background: hex }} aria-hidden />}
                {l.colour ? `${l.colour} · ` : ''}Size {l.size}
              </p>
              {prob && (
                <p className="cl-p" role="alert">
                  {prob.problem === 'unavailable' ? 'No longer available.' : prob.available ? `Only ${prob.available} left.` : 'Sold out.'}
                  <button type="button" onClick={() => (prob.problem === 'not_enough_stock' && prob.available ? cart.setQty(l, prob.available) : remove(l, i))}>
                    {prob.problem === 'not_enough_stock' && prob.available ? `Change to ${prob.available}` : 'Remove'}
                  </button>
                </p>
              )}
              {!prob && limit.atLimit && limit.left ? <p className="cl-n">Only {limit.left} left in this size</p> : null}
              <div className="cl-f">
                <span className="qty qty-s" role="group" aria-label={`Quantity of ${l.title}`}>
                  <button type="button" onClick={() => cart.setQty(l, l.qty - 1)} disabled={l.qty <= 1} aria-label="One less">
                    <Icon name="minus" />
                  </button>
                  <output>{l.qty}</output>
                  {/* aria-disabled at the stock limit, so focus stays on the button when it is pressed up to it */}
                  <button
                    type="button"
                    onClick={() => {
                      if (!limit.atLimit) cart.setQty(l, l.qty + 1);
                    }}
                    aria-disabled={limit.atLimit || undefined}
                    disabled={l.qty >= cart.MAX_QTY || prob?.problem === 'not_enough_stock'}
                    aria-label={limit.atLimit && limit.left ? `One more (only ${limit.left} left)` : 'One more'}
                  >
                    <Icon name="plus" />
                  </button>
                </span>
                <button type="button" className="cl-x ul" onClick={() => remove(l, i)} aria-label={`Remove ${l.title}`}>
                  Remove
                </button>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
