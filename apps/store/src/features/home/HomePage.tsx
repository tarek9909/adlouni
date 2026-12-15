import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router';
import { errorText } from '../../data/api.ts';
import { useConfig, useHome } from '../../data/queries.ts';
import type { Home } from '../../data/types.ts';
import { money } from '../../lib/format.ts';
import { reduced } from '../../motion/motion.ts';
import { useSeo } from '../../lib/seo.ts';
import { ButtonLink, ErrorBox, Eyebrow, Icon, Img, lastItalic, Lines, Photo, Seal, SectionHead, Skeleton } from '../../ui/kit.tsx';
import { ProductCard, ProductGrid } from '../../ui/ProductCard.tsx';
import { useRail } from '../../ui/Rail.tsx';
import { BuyBox, startColour } from '../product/BuyBox.tsx';
import { Hero } from './Hero.tsx';

/** A sentence whose words take their ink as it scrolls through (motion.ts); pills are small photos. */
function InkIn({ parts }: { parts: Array<string | { pill: string }> }) {
  return (
    <p className="stmt-t ink-in">
      {parts.map((part, i) =>
        typeof part === 'string' ? (
          part.split(/(\s+)/).map((w, k) => (w.trim() ? <span key={`${i}-${k}`} className="w">{w}</span> : w))
        ) : (
          <span key={i} className="pill w">
            <img src={part.pill} alt="" loading="lazy" />
          </span>
        ),
      )}
    </p>
  );
}

function SaleStrip({ promos }: { promos: Home['promotions'] }) {
  const item = promos.filter((p) => p.kind !== 'order_amount').sort((a, b) => b.value - a.value)[0];
  const offer = promos.find((p) => p.kind === 'order_amount');
  if (!item && !offer) return null;
  return (
    <Link className="strip" to="/sale">
      {item && <span>Sale · {item.kind === 'percent' ? `up to ${item.value}% off` : `${money(item.value)} off selected pieces`}</span>}
      {offer && (
        <span>
          {money(offer.value)} off orders over {money(offer.minOrderCents)}
        </span>
      )}
      <span className="ul" style={{ backgroundSize: '100% 1px' }}>
        Shop the sale
      </span>
    </Link>
  );
}

function Categories({ cats }: { cats: Home['categories'] }) {
  const r = useRail();
  const top = cats.filter((c) => !c.parent_id && c.product_count > 0);
  if (!top.length) return null;
  return (
    <section className="sec-tight cats">
      <div className="wrap">
        <SectionHead
          eyebrow="The store"
          lines={[
            <>
              Shop by <em>category</em>
            </>,
          ]}
          right={r.buttons('categories')}
        />
      </div>
      {r.rail(
        'Categories',
        top.map((c, i) => {
          const img = c.image ?? c.cover;
          return (
            <Link key={c.id} className="cat zoom-host" to={`/c/${c.slug}`} data-rv="" style={{ '--d': `${Math.min(i, 4) * 80}ms` } as CSSProperties}>
              <Photo img={img} alt="" sizes="(min-width: 860px) 24vw, 60vw" ratio="r-34" pack={!c.image} className="zoom" />
              <div className="cat-l">
                <span className="d4">
                  {c.name}
                  <sup className="sup num">{c.product_count}</sup>
                </span>
                <span className="cat-go">
                  Explore <Icon name="arrow" />
                </span>
              </div>
            </Link>
          );
        }),
      )}
      {r.bar}
    </section>
  );
}

function Banner({ b, delay }: { b: NonNullable<Home['banners']>[number]; delay: number }) {
  const body = (
    <>
      <Photo img={b.image} alt="" sizes="(min-width: 860px) 50vw, 100vw" ratio="r-45" rv="mask" className="zoom" style={{ '--d': `${delay}ms` } as CSSProperties} />
      <div className="ban-c" data-rv="" style={{ '--d': `${delay + 250}ms` } as CSSProperties}>
        {b.text && <p className="eyebrow">{b.text}</p>}
        <h3 className="d3">{lastItalic(b.title)}</h3>
        {b.button_text && (
          <span className="btn btn-light btn-sm">
            {b.button_text} <Icon name="arrow" className="arr" />
          </span>
        )}
      </div>
    </>
  );
  return b.link_url ? (
    <Link className="ban zoom-host" to={b.link_url}>
      {body}
    </Link>
  ) : (
    <div className="ban zoom-host">{body}</div>
  );
}

/** Piece of the week: a dark section with its own buy box; the photo follows the chosen colour. */
function PieceOfWeek({ week }: { week: NonNullable<Home['pieceOfWeek']> }) {
  const p = week.product;
  const [colourId, setColourId] = useState<number | null>(() => startColour(p, week.colourId));
  const photoFor = (id: number | null) => p.photos.find((ph) => ph.colourId === id && ph.kind === 'lifestyle') ?? p.photos.find((ph) => ph.colourId === id) ?? p.photos[0];
  const colours = p.colours.length ? p.colours : [{ id: null as number | null, name: '', hex: '' }];
  const title = p.title.trim().split(/\s+/);
  const head = title.length > 1 ? [title.slice(0, -1).join(' '), <em key="l">{title[title.length - 1]}</em>] : [<em key="l">{p.title}</em>];
  return (
    <section className="sec potw on-dark">
      <div className="wrap potw-in">
        <div className="potw-media">
          <div className="ph r-45" data-rv="mask" data-bb-media="">
            {colours.map((c) => {
              const ph = photoFor(c.id);
              return ph ? <Img key={c.id ?? 'none'} img={ph.urls} alt={`${p.title}${c.name ? ` in ${c.name}` : ''}`} sizes="(min-width: 860px) 45vw, 100vw" className={[ph.kind === 'lifestyle' ? '' : 'pack', c.id === colourId ? 'on' : ''].join(' ').trim() || undefined} /> : null;
            })}
          </div>
          <div className="potw-seal" data-plx="0.06">
            <Seal size={124} />
          </div>
        </div>
        <div className="potw-body">
          <Eyebrow>Piece of the week</Eyebrow>
          <h2 className="d2" data-rv="lines">
            <Lines lines={head} />
          </h2>
          {p.description && (
            <p className="lead" data-rv="">
              {p.description.split('\n')[0]}
            </p>
          )}
          <div data-rv="" data-bb="">
            <BuyBox p={p} colourId={colourId} onColour={setColourId} dark />
          </div>
          <Link className="lnk" data-rv="" to={`/products/${p.slug}`}>
            View full details <Icon name="arrow" />
          </Link>
        </div>
      </div>
    </section>
  );
}

function Spotlight({ s }: { s: NonNullable<Home['spotlight']> }) {
  const c = s.category;
  const img = c.image ?? c.cover;
  return (
    <section className="sec spot">
      <div className="wrap spot-in">
        <Link className="spot-hero zoom-host" to={`/c/${c.slug}`}>
          <Photo img={img} alt="" sizes="(min-width: 860px) 50vw, 100vw" ratio="" rv="mask" pack={!c.image} tile={false} className="zoom" />
          <div className="spot-c">
            <p className="eyebrow">{c.product_count} pieces</p>
            <h2 className="d2">{lastItalic(c.name)}</h2>
            {c.blurb && <p>{c.blurb}</p>}
            <span className="btn btn-light">
              Shop {c.name.toLowerCase()} <Icon name="arrow" className="arr" />
            </span>
          </div>
        </Link>
        <div className="pgrid-2">
          {s.items.slice(0, 4).map((p, i) => (
            <ProductCard key={p.id} p={p} delay={(i % 2) * 90} />
          ))}
        </div>
      </div>
    </section>
  );
}

/** A number that counts up as it comes into view. */
function Count({ to }: { to: number }) {
  const ref = useRef<HTMLElement>(null);
  const [v, setV] = useState(to);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced() || !('IntersectionObserver' in window) || el.getBoundingClientRect().top < innerHeight) return;
    const from = to > 100 ? to - 40 : 0;
    setV(from);
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e!.isIntersecting) return;
        io.disconnect();
        const t0 = performance.now();
        const step = (t: number) => {
          const k = Math.min(1, (t - t0) / 1500);
          setV(Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))));
          if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [to]);
  return (
    <dd ref={ref} className="num">
      {v}
    </dd>
  );
}

function Heritage({ branches }: { branches: number }) {
  return (
    <section className="sec her on-paper">
      <div className="wrap her-in">
        <div className="her-media">
          <div className="ph r-32" data-rv="mask">
            <img src="/brand/family.jpg" alt="Hajj Samer Adlouni seated in the shop, with his three sons standing behind him" loading="lazy" data-plx="0.05" />
          </div>
          <div className="her-small" data-plx="0.1">
            <div className="ph r-45" data-rv="mask" style={{ '--d': '200ms' } as CSSProperties}>
              <img src="/brand/shopfront.jpg" alt="The Adlouni shopfront at night" loading="lazy" />
            </div>
          </div>
        </div>
        <div className="her-body">
          <Eyebrow>Our story</Eyebrow>
          <h2 className="d2" data-rv="lines">
            <Lines lines={['A house that welcomes', <em key="e">every generation.</em>]} />
          </h2>
          <p className="lead" data-rv="">
            Hajj Samer Adlouni opened the shop in Saida, and it has dressed the city’s families ever since: children, youth and men, from the eldest to the youngest. Today his sons work beside him.
          </p>
          <dl className="her-stats" data-rv="">
            <div>
              <dt>Since</dt>
              <Count to={1977} />
            </div>
            {branches > 0 && (
              <div>
                <dt>{branches === 1 ? 'Shop' : 'Branches'}</dt>
                <Count to={branches} />
              </div>
            )}
            <div>
              <dt>Sizes up to</dt>
              <dd className="num">6XL</dd>
            </div>
          </dl>
          <div data-rv="">
            <ButtonLink to="/about#film" variant="outline">
              <Icon name="play" /> Watch the film
            </ButtonLink>
          </div>
        </div>
      </div>
    </section>
  );
}

function Lookbook({ items }: { items: NonNullable<Home['lookbook']> }) {
  const row = (copy: boolean): ReactNode =>
    items.map((l) => (
      <Link key={`${copy}${l.id}`} className="look" to={`/products/${l.product.slug}`} tabIndex={copy ? -1 : undefined}>
        <Photo img={l.image} alt={copy ? '' : `${l.product.title}, worn`} sizes="(min-width: 860px) 21vw, 60vw" ratio="r-34" />
        <span className="look-l">
          <span>{l.product.title}</span>
          <span className="num">{money(l.product.priceCents)}</span>
        </span>
      </Link>
    ));
  return (
    <section className="sec looks">
      <div className="wrap">
        <SectionHead
          eyebrow="Lookbook"
          lines={[
            <>
              Worn <em>well</em>
            </>,
          ]}
          right={<span className="muted">Tap a photo to shop the piece</span>}
        />
      </div>
      <div className="mq looks-mq" data-rv="fade">
        <div className="mq-track">{row(false)}</div>
        <div className="mq-track" aria-hidden>
          {row(true)}
        </div>
      </div>
    </section>
  );
}

const SERVICES = [
  ['cash', 'Cash on delivery', 'Pay when your order arrives.'],
  ['user', 'No account needed', 'Order with your name and phone.'],
  ['swap', 'Easy exchanges', 'Wrong size? We swap it.'],
  ['truck', 'Delivery across Lebanon', 'The fee depends on your region.'],
] as const;

export default function HomePage() {
  const home = useHome();
  const cfg = useConfig();
  // home tab reads as the brand line: name first, then the heritage line (docs/brand-identity.html)
  const homeTitle = `${cfg.data?.store.name ?? 'Adlouni Stores'} · Dressing Saida since 1977`;
  useSeo(homeTitle, 'Lebanese menswear since 1977. Cash on delivery, no account needed.', homeTitle);
  const h = home.data;

  if (home.error && !h) return <ErrorBox message={errorText(home.error)} onRetry={() => home.refetch()} />;
  if (!h)
    return (
      <>
        <section className="hero hero-plain" aria-busy="true" />
        <div className="sheet">
          <div className="wrap sec">
            <Skeleton style={{ height: 160 }} />
          </div>
        </div>
      </>
    );

  const banners = h.banners ?? [];
  const lookbook = h.lookbook ?? [];
  const branches = cfg.data?.branches?.length ?? 0;
  return (
    <>
      <Hero slides={h.slides} video={h.heroVideo ?? false} />
      <div className="sheet">
        <SaleStrip promos={h.promotions} />

        <Categories cats={h.categories} />

        {h.featured.length > 0 && (
          <section className="sec feat">
            <div className="wrap">
              <SectionHead
                eyebrow="Chosen this week"
                lines={[
                  <>
                    Featured <em>pieces</em>
                  </>,
                ]}
                right={<span className="muted num">{h.featured.length} pieces</span>}
              />
              <ProductGrid items={h.featured} />
            </div>
          </section>
        )}

        {banners.length > 0 && (
          <section className="sec-tight">
            <div className="wrap duo">
              {banners.map((b, i) => (
                <div key={b.id} style={banners.length % 2 && i === banners.length - 1 ? { gridColumn: '1 / -1' } : undefined}>
                  <Banner b={b} delay={(i % 2) * 120} />
                </div>
              ))}
            </div>
          </section>
        )}

        {h.pieceOfWeek && <PieceOfWeek week={h.pieceOfWeek} />}
        {h.spotlight && <Spotlight s={h.spotlight} />}
        <Heritage branches={branches} />
        {lookbook.length >= 4 && <Lookbook items={lookbook} />}

        <section className="sec-tight svc">
          <div className="wrap svc-in">
            {SERVICES.map(([ic, t, d], i) => (
              <div key={t} className="svc-i" data-rv="" style={{ '--d': `${i * 90}ms` } as CSSProperties}>
                <Icon name={ic} />
                <p className="d4">{t}</p>
                <p className="muted">{d}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="sec stmt">
          <div className="wrap">
            <Eyebrow>Dressed by family</Eyebrow>
            <InkIn parts={['Dressing Saida’s families since 1977. From the eldest', { pill: '/brand/founder.jpg' }, 'to the youngest', { pill: '/brand/youngest.jpg' }, ', every piece is given its due.']} />
            <div className="stmt-f" data-rv="">
              <Link className="lnk" to="/about">
                Our story <Icon name="arrow" />
              </Link>
              <span className="muted">Hajj Samer Adlouni · Saida</span>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
