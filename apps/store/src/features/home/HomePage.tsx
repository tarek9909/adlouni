import { Link } from 'react-router';
import { useConfig, useHome } from '../../data/queries.ts';
import type { Home } from '../../data/types.ts';
import { cx, money, timeLeft } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { ButtonLink, Container, ErrorBox, Photo, Skeleton } from '../../ui/kit.tsx';
import { ProductGrid } from '../../ui/ProductCard.tsx';
import { Carousel } from './Carousel.tsx';
import { errorText } from '../../data/api.ts';

type Banner = NonNullable<Home['banners']>[number];

function SaleStrip({ promos }: { promos: Home['promotions'] }) {
  const item = promos.filter((p) => p.kind !== 'order_amount').sort((a, b) => b.value - a.value)[0];
  const offer = promos.find((p) => p.kind === 'order_amount');
  if (!item && !offer) return null;
  const ends = item ? timeLeft(item.endsAt) : null;
  return (
    <Link to="/sale" className="block bg-ink text-cream transition-colors hover:bg-black">
      <Container className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 py-3.5 text-center text-[13px] font-medium tracking-wide uppercase sm:text-sm">
        {item && <span>Sale · {item.kind === 'percent' ? `up to ${item.value}% off` : `${money(item.value)} off selected pieces`}</span>}
        {offer && <span>{money(offer.value)} off orders over {money(offer.minOrderCents)}</span>}
        {ends && <span suppressHydrationWarning>Ends in {ends}</span>}
        <span className="underline underline-offset-4">Shop the sale</span>
      </Container>
    </Link>
  );
}

function Section({ title, link, children }: { title: string; link?: { to: string; label: string }; children: React.ReactNode }) {
  return (
    <section className="mt-16 sm:mt-20">
      <Container>
        <div className="mb-6 flex items-end justify-between gap-4 sm:mb-8">
          <h2 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">{title}</h2>
          {link && (
            <Link to={link.to} className="shrink-0 text-[13px] font-medium tracking-wider uppercase underline-offset-8 hover:underline">
              {link.label}
            </Link>
          )}
        </div>
        {children}
      </Container>
    </section>
  );
}

/**
 * A lifestyle photo set from the dashboard (Home page, Banners). "wide" runs the full width of the
 * screen; "tile" is one of two side by side on tablets and laptops. The whole photo is the link.
 */
function BannerCard({ b, wide }: { b: Banner; wide: boolean }) {
  const inner = (
    <>
      <Photo
        img={b.image}
        alt={b.title}
        sizes={wide ? '100vw' : '(min-width: 640px) 50vw, 100vw'}
        ratio={wide ? 'aspect-[4/5] sm:aspect-[16/9] lg:aspect-[21/9]' : 'aspect-[4/5]'}
        className="[&_img]:transition-transform [&_img]:duration-700 group-hover:[&_img]:scale-[1.03]"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
      <div className={cx('absolute inset-x-0 bottom-0 flex flex-col items-start gap-3 text-white', wide ? 'p-6 pb-8 sm:p-12 lg:p-16' : 'p-6 sm:p-8')}>
        <h2 className={cx('font-display leading-[1.05] font-medium tracking-tight', wide ? 'text-3xl sm:text-5xl' : 'text-2xl sm:text-3xl')}>{b.title}</h2>
        {b.text && <p className="max-w-md text-[15px] text-white/90 sm:text-base">{b.text}</p>}
        {b.button_text && <span className="mt-1 inline-flex h-11 items-center bg-cream px-6 text-[13px] font-medium tracking-widest text-ink uppercase">{b.button_text}</span>}
      </div>
    </>
  );
  return b.link_url ? (
    <Link to={b.link_url} className="group relative block overflow-hidden">
      {inner}
    </Link>
  ) : (
    <div className="group relative overflow-hidden">{inner}</div>
  );
}

/** One banner runs full width; two or more sit in pairs (a last odd one runs full width). */
function Banners({ items }: { items: Banner[] }) {
  if (!items.length) return null;
  if (items.length === 1)
    return (
      <section className="mt-16 sm:mt-20" aria-label={items[0]!.title}>
        <BannerCard b={items[0]!} wide />
      </section>
    );
  return (
    <section className="mt-16 sm:mt-20">
      <Container className="grid gap-4 sm:grid-cols-2 sm:gap-5">
        {items.map((b, k) => (
          <div key={b.id} className={cx(k === items.length - 1 && items.length % 2 === 1 && 'sm:col-span-2')}>
            <BannerCard b={b} wide={k === items.length - 1 && items.length % 2 === 1} />
          </div>
        ))}
      </Container>
    </section>
  );
}

export default function HomePage() {
  const home = useHome();
  const cfg = useConfig();
  // home tab reads as the brand line: name first, then the heritage line (docs/brand-identity.html)
  const homeTitle = `${cfg.data?.store.name ?? 'Adlouni Stores'} · Dressing Saida since 1977`;
  useSeo(homeTitle, 'Lebanese menswear since 1977. Cash on delivery, no account needed.', homeTitle);
  const h = home.data;
  const banners = h?.banners ?? [];
  const firstCategory = h?.categories[0];

  if (home.error && !h) return <ErrorBox message={errorText(home.error)} onRetry={() => home.refetch()} />;

  return (
    <>
      {h ? (
        h.slides.length ? (
          <Carousel slides={h.slides} />
        ) : (
          <section className="bg-soft">
            <Container className="flex flex-col items-start gap-5 py-20 sm:py-28">
              <h1 className="font-display text-4xl font-medium tracking-tight sm:text-6xl">Dressed by family.</h1>
              <p className="max-w-lg text-ink-2 sm:text-lg">Dressing Saida’s families since 1977, from the eldest to the youngest. Pay cash when it arrives.</p>
              {firstCategory && <ButtonLink to={`/c/${firstCategory.slug}`}>Shop {firstCategory.name}</ButtonLink>}
            </Container>
          </section>
        )
      ) : (
        <Skeleton className="aspect-[4/5] w-full sm:aspect-[16/10] lg:aspect-[21/9] lg:max-h-[78vh]" />
      )}
      {h && <SaleStrip promos={h.promotions} />}

      {h && h.categories.length > 0 && (
        <Section title="Shop by category">
          {/* scroll-px-4 keeps snapped cards inside the page margin; without it snap-start pins them to the screen edge */}
          <ul className="no-scrollbar -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-3 sm:gap-5 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-5">
            {h.categories.map((c) => (
              <li key={c.id} className="w-[40vw] max-w-[220px] shrink-0 snap-start sm:w-auto sm:max-w-none">
                <Link to={`/c/${c.slug}`} className="group block">
                  <div className="relative overflow-hidden">
                    {c.image ? (
                      <Photo img={c.image} alt="" sizes="(min-width: 1024px) 20vw, (min-width: 640px) 33vw, 42vw" ratio="aspect-[3/4]" className="[&_img]:transition-transform [&_img]:duration-700 group-hover:[&_img]:scale-[1.04]" />
                    ) : (
                      <div className="flex aspect-[3/4] items-end bg-soft p-4 transition-colors group-hover:bg-soft-2">
                        <span className="font-display text-5xl font-medium text-ink/10">{c.name.slice(0, 1)}</span>
                      </div>
                    )}
                  </div>
                  <p className="mt-3 flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate font-display text-base font-medium sm:text-lg">{c.name}</span>
                    <span className="shrink-0 text-[13px] text-ink-3">{c.product_count}</span>
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* the first lifestyle banner between the categories and the featured pieces, the rest after them */}
      <Banners items={banners.slice(0, 1)} />

      {(!h || h.featured.length > 0) && (
        <Section title="Featured">
          <ProductGrid items={h?.featured} loading={!h} count={4} />
        </Section>
      )}

      <Banners items={banners.slice(1)} />

      <section className="mt-20">
        <Container className="grid gap-8 border-y border-line py-12 text-center sm:grid-cols-3">
          {[
            ['Cash on delivery', 'Pay when your order arrives.'],
            ['No account needed', 'Order with your name and phone.'],
            ['Easy exchanges', 'Wrong size? We swap it.'],
          ].map(([t, d]) => (
            <div key={t}>
              <p className="font-display text-lg font-medium">{t}</p>
              <p className="mt-1 text-sm text-ink-2">{d}</p>
            </div>
          ))}
        </Container>
      </section>
    </>
  );
}
