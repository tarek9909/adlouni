import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { panels } from '../../app/ui-state.ts';
import { cart, useCart } from '../../data/cart.ts';
import type { Product } from '../../data/types.ts';
import { cx, money } from '../../lib/format.ts';
import { Icon, Price } from '../../ui/kit.tsx';
import { addableQty } from '../cart/logic.ts';

export type ColourOption = { id: number | null; name: string; hex: string };

/**
 * The product's colours, plus "No colour" only for stock that has none and is still in stock: a product that
 * has colours never offers a "No colour" choice with nothing behind it (audit P3.3).
 */
export function colourOptions(p: Product): ColourOption[] {
  const none = p.availability.some((a) => a.colourId === null && a.inStock);
  return p.colours.length && none ? [...p.colours, { id: null, name: 'No colour', hex: '#E9E5E1' }] : p.colours.length ? p.colours : [{ id: null, name: '', hex: '#E9E5E1' }];
}

/** The colour to start on: the one asked for if it has stock, else the first with stock. */
export function startColour(p: Product, wanted?: number | null): number | null {
  const opts = colourOptions(p);
  const inStock = (id: number | null) => p.availability.some((a) => a.colourId === id && a.inStock);
  if (wanted !== undefined && opts.some((c) => c.id === wanted)) return wanted;
  return (opts.find((c) => inStock(c.id)) ?? opts[0])?.id ?? null;
}

export interface BuyBoxHandle {
  add: () => void;
}

/**
 * Colour, size, quantity and Add to cart (styles/pages.css .bb). `full` adds the quantity stepper
 * (the product page); on a dark section the controls turn light.
 */
export const BuyBox = forwardRef<BuyBoxHandle, { p: Product; colourId: number | null; onColour: (id: number | null) => void; full?: boolean; dark?: boolean; onGuide?: () => void }>(function BuyBox(
  { p, colourId, onColour, full, dark, onGuide },
  ref,
) {
  const opts = useMemo(() => colourOptions(p), [p]);
  const [sizeId, setSizeId] = useState<number | null>(null);
  const [qty, setQty] = useState(1);
  const [need, setNeed] = useState(false);
  const [added, setAdded] = useState(false);
  const sizesRef = useRef<HTMLDivElement>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const avail = (s: number) => p.availability.find((a) => a.colourId === colourId && a.sizeId === s);
  const chosen = sizeId ? avail(sizeId) : undefined;
  const colour = opts.find((c) => c.id === colourId);
  const soldOutAll = !p.availability.some((a) => a.inStock);
  // what the cart holds of this size already counts against the stock (P2.13)
  const inCart = useCart().find((l) => l.productId === p.id && l.colourId === colourId && l.sizeId === sizeId)?.qty ?? 0;
  const maxQty = addableQty(chosen?.left, inCart);
  const allInCart = !!sizeId && !!chosen?.inStock && maxQty === 0;
  const amount = Math.min(qty, Math.max(1, maxQty));
  const inStockSizes = p.sizes.filter((s) => avail(s.id)?.inStock).length;

  // a size sold out in the new colour is let go
  useEffect(() => {
    if (sizeId && !avail(sizeId)?.inStock) setSizeId(null);
    setQty(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colourId]);

  function add() {
    if (soldOutAll) return;
    if (allInCart) return;
    if (!sizeId || !chosen?.inStock) {
      setNeed(true);
      sizesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const photo = p.photos.find((ph) => ph.colourId === colourId && ph.kind !== 'lifestyle') ?? p.photos.find((ph) => ph.kind !== 'lifestyle') ?? p.photos[0];
    cart.add({ productId: p.id, colourId, sizeId, qty: amount, title: p.title, slug: p.slug, colour: colourId === null ? '' : (colour?.name ?? ''), size: p.sizes.find((s) => s.id === sizeId)?.label ?? '', image: photo?.urls.small ?? null });
    setAdded(true);
    timers.current.push(setTimeout(() => panels.set('cart'), 520));
    timers.current.push(setTimeout(() => setAdded(false), 2200));
  }
  useImperativeHandle(ref, () => ({ add }));

  const note = soldOutAll
    ? 'Sold out in every size'
    : allInCart
      ? chosen?.left
        ? `All ${inCart} left are in your cart`
        : 'This is the most you can order at once'
      : need
      ? 'Choose your size first.'
      : chosen?.left
        ? `Only ${chosen.left} left in this size`
        : chosen?.inStock
          ? 'In stock · cash on delivery'
          : `${inStockSizes} of ${p.sizes.length} sizes in stock${colour?.name ? ` in ${colour.name}` : ''}`;

  return (
    <div className="bb">
      <div className="bb-price">
        <Price cents={p.priceCents} was={p.originalPriceCents} className="bb-p" />
        {p.badge && !soldOutAll && <span className={cx('tag', dark && 'tag-soft')}>{p.badge.replace('-', '−')}</span>}
        {soldOutAll && <span className="tag tag-soft">Sold out</span>}
      </div>
      {p.colours.length > 0 && (
        <div className="bb-f">
          <p className="bb-l">
            <span className="label">Colour</span>
            <span className="bb-v">{colour?.name}</span>
          </p>
          <div className="bb-sws" role="radiogroup" aria-label="Colour">
            {opts.map((c) => {
              const any = p.availability.some((a) => a.colourId === c.id && a.inStock);
              return (
                <button
                  key={c.id ?? 'none'}
                  type="button"
                  className={cx('sw', !any && 'is-out')}
                  role="radio"
                  aria-checked={c.id === colourId}
                  aria-label={`${c.name}${any ? '' : ', sold out'}`}
                  title={c.name}
                  style={{ background: c.hex }}
                  onClick={() => onColour(c.id)}
                />
              );
            })}
          </div>
        </div>
      )}
      <div className="bb-f" ref={sizesRef} style={{ scrollMarginTop: 120 }}>
        <p className="bb-l">
          <span className="label">Size</span>
          {onGuide && (
            <button type="button" className="bb-guide ul" onClick={onGuide}>
              <Icon name="ruler" />
              Size guide
            </button>
          )}
        </p>
        <div className="sizes" role="radiogroup" aria-label="Size">
          {p.sizes.map((s) => {
            const a = avail(s.id);
            const ok = !!a?.inStock;
            return (
              <button
                key={s.id}
                type="button"
                className={cx('size', !ok && 'is-out')}
                role="radio"
                aria-checked={s.id === sizeId}
                aria-disabled={!ok}
                aria-label={`${s.label}${ok ? (a?.left ? `, only ${a.left} left` : '') : ', sold out'}`}
                onClick={() => {
                  if (!ok) return;
                  setSizeId(s.id);
                  setNeed(false);
                  setQty(1);
                }}
              >
                {s.label}
              </button>
            );
          })}
        </div>
        <p className={cx('bb-note', need && 'is-need')} aria-live="polite">
          {note}
        </p>
      </div>
      <div className="bb-buy">
        {full && (
          <span className="qty" role="group" aria-label="Quantity">
            <button type="button" onClick={() => setQty((x) => Math.max(1, x - 1))} disabled={qty <= 1} aria-label="One less">
              <Icon name="minus" />
            </button>
            <output aria-live="polite">{amount}</output>
            <button type="button" onClick={() => setQty((x) => Math.min(maxQty, x + 1))} disabled={!sizeId || amount >= maxQty} aria-label="One more">
              <Icon name="plus" />
            </button>
          </span>
        )}
        <button type="button" className={cx('btn btn-lg bb-add', dark && 'btn-light', added && 'is-added')} disabled={soldOutAll || allInCart} onClick={add} data-add="">
          {soldOutAll ? (
            'Sold out'
          ) : allInCart ? (
            'Already in your cart'
          ) : added ? (
            <>
              <Icon name="check" /> Added to cart
            </>
          ) : sizeId ? (
            `Add to cart · ${money(p.priceCents * amount)}`
          ) : (
            'Choose a size'
          )}
        </button>
      </div>
    </div>
  );
});
