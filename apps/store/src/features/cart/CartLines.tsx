import { Link } from 'react-router';
import { cart, type CartLine } from '../../data/cart.ts';
import type { Quote } from '../../data/types.ts';
import { cx } from '../../lib/format.ts';
import { Icon, Price } from '../../ui/kit.tsx';

export function problemFor(q: Quote | undefined, l: Pick<CartLine, 'productId' | 'colourId' | 'sizeId'>) {
  return q?.problems.find((p) => p.productId === l.productId && p.colourId === l.colourId && p.sizeId === l.sizeId);
}
export const lineFor = (q: Quote | undefined, l: Pick<CartLine, 'productId' | 'colourId' | 'sizeId'>) => q?.lines.find((x) => x.productId === l.productId && x.colourId === l.colourId && x.sizeId === l.sizeId);

export function CartLines({ lines, q, compact }: { lines: CartLine[]; q: Quote | undefined; compact?: boolean }) {
  return (
    <ul className="divide-y divide-line">
      {lines.map((l) => {
        const ql = lineFor(q, l);
        const prob = problemFor(q, l);
        return (
          <li key={cart.keyOf(l)} className={cx('flex gap-4', compact ? 'py-4' : 'py-5')}>
            {/* the photo repeats the title link beside it: hidden from screen readers and the Tab order */}
            <Link to={`/products/${l.slug}`} className="w-20 shrink-0 sm:w-24" aria-hidden tabIndex={-1}>
              <div className="aspect-[4/5] overflow-hidden bg-soft">{l.image && <img src={l.image} alt="" className="size-full object-cover" loading="lazy" />}</div>
            </Link>
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex justify-between gap-3">
                <Link to={`/products/${l.slug}`} className="line-clamp-2 text-[15px] leading-snug hover:underline">
                  {l.title}
                </Link>
                {ql ? <Price cents={ql.lineTotalCents} was={ql.originalUnitPriceCents > ql.unitPriceCents ? ql.originalUnitPriceCents * ql.qty : null} className="shrink-0 text-[15px]" /> : null}
              </div>
              <p className="mt-1 text-[13px] text-ink-2">
                {l.colour} · {l.size}
              </p>
              {prob && (
                <p className="mt-1 text-[13px] text-accent" role="alert">
                  {prob.problem === 'unavailable' ? 'No longer available.' : prob.available ? `Only ${prob.available} left.` : 'Sold out.'}{' '}
                  <button type="button" className="underline" onClick={() => (prob.problem === 'not_enough_stock' && prob.available ? cart.setQty(l, prob.available) : cart.remove(l))}>
                    {prob.problem === 'not_enough_stock' && prob.available ? `Change to ${prob.available}` : 'Remove'}
                  </button>
                </p>
              )}
              <div className="mt-auto flex items-center justify-between pt-3">
                <div className="flex h-10 items-center border border-line" role="group" aria-label={`Quantity of ${l.title}`}>
                  <button type="button" className="flex size-10 items-center justify-center disabled:opacity-30" onClick={() => cart.setQty(l, l.qty - 1)} disabled={l.qty <= 1} aria-label="One less">
                    <Icon name="minus" className="size-4" />
                  </button>
                  <span className="w-7 text-center text-sm tabular">{l.qty}</span>
                  <button type="button" className="flex size-10 items-center justify-center disabled:opacity-30" onClick={() => cart.setQty(l, l.qty + 1)} disabled={l.qty >= cart.MAX_QTY || (prob?.problem === 'not_enough_stock')} aria-label="One more">
                    <Icon name="plus" className="size-4" />
                  </button>
                </div>
                <button type="button" onClick={() => cart.remove(l)} className="flex h-10 items-center gap-1.5 px-1 text-[13px] text-ink-2 underline-offset-4 hover:text-ink hover:underline" aria-label={`Remove ${l.title}`}>
                  <Icon name="trash" className="size-4" /> Remove
                </button>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

