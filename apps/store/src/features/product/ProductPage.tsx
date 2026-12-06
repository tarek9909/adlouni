import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { panels } from '../../app/ui-state.ts';
import { ApiError, errorText } from '../../data/api.ts';
import { cart } from '../../data/cart.ts';
import { useProduct } from '../../data/queries.ts';
import type { Product } from '../../data/types.ts';
import { cx, money, timeLeft } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { Button, ButtonLink, Container, ErrorBox, Icon, Photo, Price, Skeleton } from '../../ui/kit.tsx';
import { ProductGrid } from '../../ui/ProductCard.tsx';

const Drawer = lazy(() => import('../../ui/Drawer.tsx').then((m) => ({ default: m.Drawer })));

export default function ProductPage() {
  const { slug = '' } = useParams();
  const q = useProduct(slug);
  if (q.isLoading) return <ProductSkeleton />;
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <Container className="py-24 text-center">
        <p className="font-display text-3xl">This piece is no longer available</p>
        <p className="mt-3 text-ink-2">It may have sold out or been taken down.</p>
        <ButtonLink to="/" className="mt-8">
          Back to the shop
        </ButtonLink>
      </Container>
    );
  if (q.error || !q.data) return <ErrorBox message={errorText(q.error)} onRetry={() => q.refetch()} />;
  return <View key={q.data.id} p={q.data} />;
}

function ProductSkeleton() {
  return (
    <Container className="grid gap-8 pt-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(360px,1fr)] lg:gap-14 lg:pt-10">
      <Skeleton className="aspect-[4/5]" />
      <div className="space-y-4">
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-6 w-1/4" />
        <Skeleton className="mt-8 h-24" />
        <Skeleton className="h-14" />
      </div>
    </Container>
  );
}

function Gallery({ photos, title, colourId }: { photos: Product['photos']; title: string; colourId: number | null }) {
  // the chosen colour's photos first, then photos for every colour
  const list = useMemo(() => {
    if (!colourId) return photos;
    const mine = photos.filter((p) => p.colourId === colourId);
    return mine.length ? [...mine, ...photos.filter((p) => p.colourId !== colourId)] : photos;
  }, [photos, colourId]);
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setIndex(0);
    strip.current?.scrollTo({ left: 0 });
  }, [colourId]);

  if (!list.length) return <Photo img={null} alt="" sizes="100vw" />;
  return (
    <>
      {/* phone and tablet: swipe */}
      <div className="relative -mx-4 sm:mx-0 lg:hidden">
        <div
          ref={strip}
          className="no-scrollbar flex snap-x snap-mandatory overflow-x-auto"
          onScroll={(e) => {
            const el = e.currentTarget;
            setIndex(Math.round(el.scrollLeft / el.clientWidth));
          }}
        >
          {list.map((ph, k) => (
            <button key={ph.id} type="button" className="w-full shrink-0 snap-center" onClick={() => setZoom(k)} aria-label={`Zoom photo ${k + 1}`}>
              <Photo img={ph.urls} alt={k === 0 ? title : `${title}, photo ${k + 1}`} sizes="100vw" priority={k === 0} />
            </button>
          ))}
        </div>
        {list.length > 1 && (
          <div className="absolute inset-x-0 bottom-3 flex justify-center gap-1.5" aria-hidden>
            {list.map((ph, k) => (
              <span key={ph.id} className={cx('h-1.5 rounded-full bg-ink transition-all', k === index ? 'w-5' : 'w-1.5 opacity-30')} />
            ))}
          </div>
        )}
      </div>
      {/* laptop and up: a column of large photos, two per row after the first */}
      <div className="hidden gap-2 lg:grid lg:grid-cols-2">
        {list.map((ph, k) => (
          <button key={ph.id} type="button" onClick={() => setZoom(k)} className={cx('cursor-zoom-in', k === 0 && 'col-span-2')} aria-label={`Zoom photo ${k + 1}`}>
            <Photo img={ph.urls} alt={k === 0 ? title : `${title}, photo ${k + 1}`} sizes={k === 0 ? '(min-width: 1024px) 55vw, 100vw' : '(min-width: 1024px) 28vw, 50vw'} priority={k === 0} />
          </button>
        ))}
      </div>
      {zoom !== null && (
        <div className="fixed inset-0 z-50 flex animate-fade flex-col bg-white" role="dialog" aria-modal="true" aria-label="Photo zoom">
          <div className="flex h-16 items-center justify-between px-4">
            <span className="text-sm text-ink-2 tabular">
              {zoom + 1} / {list.length}
            </span>
            <button type="button" autoFocus className="flex size-11 items-center justify-center" onClick={() => setZoom(null)} aria-label="Close zoom" onKeyDown={(e) => e.key === 'Escape' && setZoom(null)}>
              <Icon name="close" />
            </button>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto">
            <img src={list[zoom]!.urls.large} alt={title} className="max-h-full max-w-full object-contain" />
            {list.length > 1 && (
              <>
                <button type="button" className="absolute left-3 flex size-12 items-center justify-center rounded-full bg-white shadow" onClick={() => setZoom((zoom - 1 + list.length) % list.length)} aria-label="Previous photo">
                  <Icon name="chevron-left" />
                </button>
                <button type="button" className="absolute right-3 flex size-12 items-center justify-center rounded-full bg-white shadow" onClick={() => setZoom((zoom + 1) % list.length)} aria-label="Next photo">
                  <Icon name="chevron-right" />
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function View({ p }: { p: Product }) {
  useSeo(p.title, p.description);
  const hasNoColourVariant = p.availability.some((a) => a.colourId === null);
  const colourOptions = useMemo(() => (p.colours.length && hasNoColourVariant ? [...p.colours, { id: null, name: 'No colour', hex: '#E9E5E1' }] : p.colours), [p.colours, hasNoColourVariant]);
  const firstInStock = colourOptions.find((c) => p.availability.some((a) => a.colourId === c.id && a.inStock)) ?? colourOptions[0];
  const [colourId, setColourId] = useState<number | null>(firstInStock?.id ?? null);
  const [sizeId, setSizeId] = useState<number | null>(null);
  const [qty, setQty] = useState(1);
  const [needSize, setNeedSize] = useState(false);
  const [guide, setGuide] = useState(false);
  const sizeBlock = useRef<HTMLFieldSetElement>(null);
  const avail = (s: number) => p.availability.find((a) => a.colourId === colourId && a.sizeId === s);
  const chosen = sizeId ? avail(sizeId) : undefined;
  const colour = colourOptions.find((c) => c.id === colourId);
  const soldOutAll = !p.availability.some((a) => a.inStock);
  const maxQty = chosen?.left ?? 10;
  const ends = timeLeft(p.promotionEndsAt);

  useEffect(() => {
    if (sizeId && !avail(sizeId)?.inStock) setSizeId(null);
    setQty(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colourId]);

  function add() {
    if (!sizeId || !chosen?.inStock) {
      setNeedSize(true);
      sizeBlock.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const photo = p.photos.find((ph) => ph.colourId === colourId) ?? p.photos[0];
    cart.add({ productId: p.id, colourId, sizeId, qty, title: p.title, slug: p.slug, colour: colourId === null ? '' : colour?.name ?? '', size: p.sizes.find((s) => s.id === sizeId)?.label ?? '', image: photo?.urls.small ?? null });
    panels.set('cart');
  }

  const addLabel = soldOutAll ? 'Sold out' : !sizeId ? 'Choose a size' : `Add to cart · ${money(p.priceCents * qty)}`;

  return (
    <>
      <Container className="pt-4 sm:pt-6 lg:pt-10">
        <nav aria-label="Breadcrumb" className="mb-4 text-[13px] text-ink-3">
          <Link to="/" className="hover:text-ink">
            Home
          </Link>{' '}
          /{' '}
          <Link to={`/c/${p.category.slug}`} className="hover:text-ink">
            {p.category.name}
          </Link>
        </nav>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(360px,1fr)] lg:gap-14">
          <Gallery photos={p.photos} title={p.title} colourId={colourId} />
          <div className="lg:sticky lg:top-24 lg:self-start">
            <h1 className="font-display text-3xl leading-tight font-medium tracking-tight sm:text-4xl">{p.title}</h1>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Price cents={p.priceCents} was={p.originalPriceCents} className="text-xl font-medium" />
              {p.badge && <span className="rounded-full bg-ink px-3 py-1 text-[12px] font-medium tracking-wide text-cream">{p.badge}</span>}
              {ends && <span suppressHydrationWarning className="text-[13px] font-medium text-accent">Sale ends in {ends}</span>}
            </div>

            {p.colours.length > 0 && (
              <fieldset className="mt-8">
                <legend className="mb-3 text-[13px] tracking-wide">
                  <span className="font-semibold uppercase">Colour</span> <span className="text-ink-2">· {colour?.name}</span>
                </legend>
                <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Colour">
                  {colourOptions.map((c) => {
                    const any = p.availability.some((a) => a.colourId === c.id && a.inStock);
                    return (
                      <button
                        key={c.id ?? 'none'}
                        type="button"
                        role="radio"
                        aria-checked={c.id === colourId}
                        aria-label={`${c.name}${any ? '' : ', sold out'}`}
                        title={c.name}
                        onClick={() => setColourId(c.id)}
                        className={cx('relative size-11 rounded-full border transition', c.id === colourId ? 'border-ink ring-2 ring-ink ring-offset-2' : 'border-black/15 hover:ring-2 hover:ring-line hover:ring-offset-2', !any && 'opacity-40')}
                        style={{ background: c.hex }}
                      >
                        {!any && <span className="absolute inset-0 m-auto h-px w-full rotate-45 bg-ink" aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}

            <fieldset ref={sizeBlock} className="mt-7 scroll-mt-28">
              <div className="mb-3 flex items-center justify-between">
                <legend className="text-[13px] font-semibold tracking-wide uppercase">Size</legend>
                {p.sizeGuide && (
                  <button type="button" onClick={() => setGuide(true)} className="inline-flex items-center gap-1.5 text-[13px] underline underline-offset-4">
                    <Icon name="ruler" className="size-4" /> Size guide
                  </button>
                )}
              </div>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-5" role="radiogroup" aria-label="Size">
                {p.sizes.map((s) => {
                  const a = avail(s.id);
                  const ok = !!a?.inStock;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="radio"
                      aria-checked={s.id === sizeId}
                      aria-disabled={!ok}
                      aria-label={`${s.label}${ok ? (a?.left ? `, only ${a.left} left` : '') : ', sold out'}`}
                      onClick={() => {
                        if (!ok) return;
                        setSizeId(s.id);
                        setNeedSize(false);
                        setQty(1);
                      }}
                      className={cx(
                        'relative h-12 rounded-[2px] border text-[15px] transition-colors',
                        s.id === sizeId ? 'border-ink bg-ink text-cream' : ok ? 'border-line hover:border-ink' : 'cursor-not-allowed border-line text-ink-3 line-through',
                      )}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
              <p className={cx('mt-3 min-h-5 text-[13px]', needSize ? 'text-danger' : chosen?.left ? 'font-medium text-ink' : 'text-ink-2')} aria-live="polite">
                {needSize ? 'Choose your size first.' : chosen?.left ? `Only ${chosen.left} left in this size` : chosen?.inStock ? 'In stock · cash on delivery' : soldOutAll ? 'Sold out in every size' : ' '}
              </p>
            </fieldset>

            <div className="mt-4 flex gap-3">
              <div className="flex h-14 items-center border border-line" role="group" aria-label="Quantity">
                <button type="button" className="flex size-12 items-center justify-center disabled:opacity-30" onClick={() => setQty((x) => Math.max(1, x - 1))} disabled={qty <= 1} aria-label="One less">
                  <Icon name="minus" className="size-4" />
                </button>
                <span className="w-8 text-center tabular" aria-live="polite">
                  {qty}
                </span>
                <button type="button" className="flex size-12 items-center justify-center disabled:opacity-30" onClick={() => setQty((x) => Math.min(maxQty, x + 1))} disabled={qty >= maxQty || !sizeId} aria-label="One more">
                  <Icon name="plus" className="size-4" />
                </button>
              </div>
              {/* on phones the sticky bar at the bottom holds this button */}
              <span className="hidden flex-1 sm:flex">
                <Button size="lg" className="w-full" onClick={add} disabled={soldOutAll}>
                  {addLabel}
                </Button>
              </span>
            </div>

            <ul className="mt-6 space-y-2 text-[13px] text-ink-2">
              <li className="flex items-center gap-2">
                <Icon name="truck" className="size-4" /> Delivery across Lebanon · pay cash on delivery
              </li>
              <li className="flex items-center gap-2">
                <Icon name="check" className="size-4" /> Wrong size? Exchanges are easy.
              </li>
            </ul>

            {(p.description || p.fabricCare) && (
              <div className="mt-8 divide-y divide-line border-y border-line">
                {p.description && (
                  <details open className="group py-4">
                    <summary className="flex cursor-pointer list-none items-center justify-between text-[13px] font-semibold tracking-wide uppercase">
                      Description <Icon name="chevron-down" className="size-4 transition-transform group-open:rotate-180" />
                    </summary>
                    <p className="mt-3 text-[15px] leading-relaxed whitespace-pre-line text-ink-2">{p.description}</p>
                  </details>
                )}
                {p.fabricCare && (
                  <details className="group py-4">
                    <summary className="flex cursor-pointer list-none items-center justify-between text-[13px] font-semibold tracking-wide uppercase">
                      Fabric &amp; care <Icon name="chevron-down" className="size-4 transition-transform group-open:rotate-180" />
                    </summary>
                    <p className="mt-3 text-[15px] leading-relaxed whitespace-pre-line text-ink-2">{p.fabricCare}</p>
                  </details>
                )}
              </div>
            )}
          </div>
        </div>

        {p.related.length > 0 && (
          <section className="mt-20">
            <h2 className="mb-6 font-display text-2xl font-medium sm:text-3xl">You may also like</h2>
            <ProductGrid items={p.related} />
          </section>
        )}
      </Container>

      {/* phone: the add button stays in reach */}
      {!soldOutAll && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-paper/95 p-3 pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur sm:hidden">
          <Button size="lg" className="w-full" onClick={add}>
            {addLabel}
          </Button>
        </div>
      )}
      <div className="h-20 sm:hidden" aria-hidden />

      {guide && p.sizeGuide && (
        <Suspense fallback={null}>
          <Drawer open={guide} onClose={() => setGuide(false)} side="bottom" title={`Size guide · ${p.sizeGuide.name}`}>
            <div className="mx-auto max-w-3xl p-5">
              <div className="overflow-x-auto">
                <table className="w-full min-w-max border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-ink">
                      <th className="py-2 pr-4 text-left font-semibold">Size</th>
                      {p.sizeGuide.table.columns.map((c) => (
                        <th key={c} className="px-3 py-2 text-right font-semibold">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {p.sizeGuide.table.rows.map((r) => (
                      <tr key={r.size} className="border-b border-line">
                        <td className="py-2.5 pr-4 font-medium">{r.size}</td>
                        {r.values.map((v, i) => (
                          <td key={i} className="px-3 py-2.5 text-right tabular">
                            {v || '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {p.sizeGuide.notes && <p className="mt-4 text-[13px] text-ink-2">{p.sizeGuide.notes}</p>}
            </div>
          </Drawer>
        </Suspense>
      )}
    </>
  );
}
