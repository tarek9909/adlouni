import { Link } from 'react-router';
import { cart, type CartLine } from '../../data/cart.ts';
import type { Quote } from '../../data/types.ts';
import { Icon, Price } from '../../ui/kit.tsx';

export function problemFor(q: Quote | undefined, l: Pick<CartLine, 'productId' | 'colourId' | 'sizeId'>) {
  return q?.problems.find((p) => p.productId === l.productId && p.colourId === l.colourId && p.sizeId === l.sizeId);
}
export const lineFor = (q: Quote | undefined, l: Pick<CartLine, 'productId' | 'colourId' | 'sizeId'>) => q?.lines.find((x) => x.productId === l.productId && x.colourId === l.colourId && x.sizeId === l.sizeId);

/** The cart's pieces with quantity steppers; prices come from the server quote. */
export function CartLines({ lines, q, onNavigate }: { lines: CartLine[]; q: Quote | undefined; onNavigate?: () => void }) {
  return (
    <ul className="cls">
      {lines.map((l) => {
        const ql = lineFor(q, l);
        const prob = problemFor(q, l);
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
                {l.colour ? `${l.colour} · ` : ''}Size {l.size}
              </p>
              {prob && (
                <p className="cl-p" role="alert">
                  {prob.problem === 'unavailable' ? 'No longer available.' : prob.available ? `Only ${prob.available} left.` : 'Sold out.'}
                  <button type="button" onClick={() => (prob.problem === 'not_enough_stock' && prob.available ? cart.setQty(l, prob.available) : cart.remove(l))}>
                    {prob.problem === 'not_enough_stock' && prob.available ? `Change to ${prob.available}` : 'Remove'}
                  </button>
                </p>
              )}
              <div className="cl-f">
                <span className="qty qty-s" role="group" aria-label={`Quantity of ${l.title}`}>
                  <button type="button" onClick={() => cart.setQty(l, l.qty - 1)} disabled={l.qty <= 1} aria-label="One less">
                    <Icon name="minus" />
                  </button>
                  <output>{l.qty}</output>
                  <button type="button" onClick={() => cart.setQty(l, l.qty + 1)} disabled={l.qty >= cart.MAX_QTY || prob?.problem === 'not_enough_stock'} aria-label="One more">
                    <Icon name="plus" />
                  </button>
                </span>
                <button type="button" className="cl-x ul" onClick={() => cart.remove(l)} aria-label={`Remove ${l.title}`}>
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
