import { useQueryClient } from '@tanstack/react-query';
import { memo, useEffect, useRef, type CSSProperties } from 'react';
import { Link } from 'react-router';
import { panels } from '../app/ui-state.ts';
import { cart } from '../data/cart.ts';
import { prefetchProduct } from '../data/queries.ts';
import type { Card } from '../data/types.ts';
import { cx } from '../lib/format.ts';
import { reduced } from '../motion/motion.ts';
import { Img, Price, Skeleton } from './kit.tsx';

/** sizes attribute matching the grid: 2 columns on phones, 3 on tablets, 4 on laptops */
export const GRID_SIZES = '(min-width: 1100px) 25vw, (min-width: 720px) 33vw, 50vw';

/** the photo of the card you clicked travels to the product page (where the browser can) */
function travel(el: HTMLElement) {
  if (reduced()) return;
  document.querySelectorAll<HTMLElement>('[style*="view-transition-name"]').forEach((x) => (x.style.viewTransitionName = ''));
  const img = el.closest('.pc')?.querySelector<HTMLElement>('.pc-a');
  if (img) img.style.viewTransitionName = 'pimg';
}

export const ProductCard = memo(function ProductCard({ p, priority, delay = 0 }: { p: Card; priority?: boolean; delay?: number }) {
  const qc = useQueryClient();
  const ref = useRef<HTMLElement>(null);
  // prefetch the product page when the card has been on screen for a moment (phones have no hover)
  useEffect(() => {
    const el = ref.current;
    if (!el || !('IntersectionObserver' in window)) return;
    let t: ReturnType<typeof setTimeout>;
    const io = new IntersectionObserver(([e]) => {
      clearTimeout(t);
      if (e!.isIntersecting) t = setTimeout(() => prefetchProduct(qc, p.slug), 600);
    });
    io.observe(el);
    return () => {
      clearTimeout(t);
      io.disconnect();
    };
  }, [qc, p.slug]);
  const warm = () => prefetchProduct(qc, p.slug);
  const to = `/products/${p.slug}`;
  // the photo-travel page transition is skipped for visitors who ask for reduced motion
  const vt = !reduced();
  const colours = p.colours ?? [];
  const more = (p.colourCount ?? colours.length) - colours.length;
  const quick = !p.soldOut && p.quick && p.quick.sizes.length > 0 ? p.quick : null;
  return (
    <article ref={ref} className={cx('pc', p.soldOut && 'is-out')} data-rv="" style={{ '--d': `${delay}ms` } as CSSProperties}>
      {/* the photo repeats the title link below it: hidden from screen readers and the Tab order */}
      <Link className="pc-media ph ph-tile r-45" to={to} aria-hidden tabIndex={-1} viewTransition={vt} onClick={(e) => travel(e.currentTarget)} onPointerEnter={warm}>
        {p.image && <Img img={p.image} alt="" sizes={GRID_SIZES} priority={priority} className="pack pc-a" />}
        {p.hoverImage && <Img img={p.hoverImage} alt="" sizes={GRID_SIZES} className={cx(!p.hoverIsLifestyle && 'pack', 'pc-b')} />}
      </Link>
      <span className="pc-tags">{p.soldOut ? <span className="tag tag-soft">Sold out</span> : p.badge ? <span className="tag">{p.badge.replace('-', '−')}</span> : null}</span>
      {quick && (
        <div className="pc-quick" role="group" aria-label={`Quick add${quick.colour ? `, ${quick.colour}` : ''}`}>
          <span className="pc-quick-l">Quick add</span>
          <span className="pc-quick-s">
            {quick.sizes.map((s) => (
              <button
                key={s.id}
                type="button"
                disabled={!s.inStock}
                aria-label={`Add size ${s.label}${s.inStock ? '' : ', sold out'}`}
                onClick={() => {
                  cart.add({ productId: p.id, colourId: quick.colourId, sizeId: s.id, qty: 1, title: p.title, slug: p.slug, colour: quick.colour, size: s.label, image: quick.image?.small ?? p.image?.small ?? null });
                  panels.set('cart');
                }}
              >
                {s.label}
              </button>
            ))}
          </span>
        </div>
      )}
      <div className="pc-info">
        {p.category && <p className="pc-cat">{p.category}</p>}
        <h3 className="pc-title">
          <Link to={to} viewTransition={vt} onClick={(e) => travel(e.currentTarget)} onPointerEnter={warm}>
            {p.title}
          </Link>
        </h3>
        <div className="pc-row">
          <Price cents={p.priceCents} was={p.originalPriceCents} />
          {colours.length > 1 && (
            <span className="pc-sw" aria-label={`${p.colourCount ?? colours.length} colours`}>
              {colours.map((c) => (
                <i key={c.name} className="sw-s" style={{ background: c.hex }} title={c.name} />
              ))}
              {more > 0 && <em>+{more}</em>}
            </span>
          )}
        </div>
      </div>
    </article>
  );
});

export function ProductGrid({ items, loading, count = 8, priorityFirst, cols, className }: { items: Card[] | undefined; loading?: boolean; count?: number; priorityFirst?: number; cols?: number; className?: string }) {
  const style = cols ? ({ '--cols': cols } as CSSProperties) : undefined;
  if (!items)
    return loading ? (
      <div className={cx('pgrid', className)} style={style} aria-busy="true">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="sk-card">
            <Skeleton />
            <Skeleton className="sk-line" style={{ width: '40%' }} />
            <Skeleton className="sk-line" style={{ width: '75%' }} />
          </div>
        ))}
      </div>
    ) : null;
  return (
    <div className={cx('pgrid', cols && 'pgrid-n', className)} style={style}>
      {items.map((p, i) => (
        <ProductCard key={p.id} p={p} priority={priorityFirst !== undefined && i < priorityFirst} delay={(i % 4) * 70} />
      ))}
    </div>
  );
}
