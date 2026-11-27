import { useQueryClient } from '@tanstack/react-query';
import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { prefetchProduct } from '../data/queries.ts';
import type { Card } from '../data/types.ts';
import { cx } from '../lib/format.ts';
import { Photo, Price, Skeleton } from './kit.tsx';

/** sizes attribute matching the grid: 2 cols phone, 3 tablet, 4 laptop, 5 wide */
export const GRID_SIZES = '(min-width: 1440px) 20vw, (min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw';

export const ProductCard = memo(function ProductCard({ p, priority }: { p: Card; priority?: boolean }) {
  const qc = useQueryClient();
  const ref = useRef<HTMLAnchorElement>(null);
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
  return (
    <Link ref={ref} to={`/products/${p.slug}`} className="group block" onPointerEnter={() => prefetchProduct(qc, p.slug)} onFocus={() => prefetchProduct(qc, p.slug)}>
      <div className="relative">
        <Photo img={p.image} alt={p.title} sizes={GRID_SIZES} priority={priority} className="transition-transform duration-500 [&_img]:transition-transform [&_img]:duration-700 group-hover:[&_img]:scale-[1.03]" />
        {p.badge && !p.soldOut && <span className="absolute top-2 left-2 rounded-full bg-ink px-2.5 py-1 text-[11px] font-medium tracking-wide text-cream">{p.badge}</span>}
        {p.soldOut && <span className="absolute inset-x-0 bottom-0 bg-white/85 py-2 text-center text-[12px] font-medium tracking-widest uppercase">Sold out</span>}
      </div>
      <div className="mt-3 flex flex-col gap-1">
        <h3 className={cx('line-clamp-2 text-[14px] leading-snug sm:text-[15px]', p.soldOut && 'text-ink-2')}>{p.title}</h3>
        <Price cents={p.priceCents} was={p.originalPriceCents} className="text-[14px] font-medium sm:text-[15px]" />
      </div>
    </Link>
  );
});

/**
 * Cards on the first page a visitor sees are shown at once: the page may arrive already drawn,
 * and a fade there would only hold back its main photo. Cards that appear later (Load more,
 * another list) rise in. Layout marks the first page as shown once it is on screen.
 */
let firstPageShown = false;
export const markFirstPageShown = () => {
  firstPageShown = true;
};
function GridItem({ children }: { children: ReactNode }) {
  const [rise] = useState(() => firstPageShown);
  return <li className={rise ? 'animate-rise' : undefined}>{children}</li>;
}

export function ProductGrid({ items, loading, count = 8, priorityFirst }: { items: Card[] | undefined; loading?: boolean; count?: number; priorityFirst?: number }) {
  return (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4 2xl:grid-cols-5">
      {items
        ? items.map((p, i) => (
            <GridItem key={p.id}>
              <ProductCard p={p} priority={priorityFirst !== undefined && i < priorityFirst} />
            </GridItem>
          ))
        : loading &&
          Array.from({ length: count }, (_, i) => (
            <li key={i}>
              <Skeleton className="aspect-[4/5]" />
              <Skeleton className="mt-3 h-4 w-3/4" />
              <Skeleton className="mt-2 h-4 w-1/3" />
            </li>
          ))}
    </ul>
  );
}
