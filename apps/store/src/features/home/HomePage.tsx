import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router';
import { errorText } from '../../data/api.ts';
import { useHome } from '../../data/queries.ts';
import type { Home, Images, SectionId } from '../../data/types.ts';
import { money, pieces } from '../../lib/format.ts';
import { reduced } from '../../motion/motion.ts';
import { useSeo } from '../../lib/seo.ts';
import { ErrorBox, Eyebrow, Icon, Img, Lines, Photo, Seal, SectionHead, Skeleton, titleLines, type IconName } from '../../ui/kit.tsx';
import { ProductCard, ProductGrid } from '../../ui/ProductCard.tsx';
import { MarqueePause, useMarqueePause } from '../../ui/MarqueePause.tsx';
import { useRail } from '../../ui/Rail.tsx';
import { BuyBox, startColour } from '../product/BuyBox.tsx';
import { SizeGuide } from '../product/SizeGuide.tsx';
import { Hero } from './Hero.tsx';
import { bestOffers } from './offers.ts';

/**
 * The home page. Every text, photo and video in it, and which sections show in what order, is
 * set in the dashboard (docs/home-dynamic-plan.md); this file holds the layout and the motion.
 */

/** A link from the dashboard: a store path stays in the app, a full address is a plain link. */
function Go({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  return /^https?:/.test(to) ? (
    <a href={to} className={className}>
      {children}
    </a>
  ) : (
    <Link to={to} className={className}>
      {children}
    </Link>
  );
}

/** A sentence whose words take their ink as it scrolls through (motion.ts); [1] and [2] are small photos. */
function InkIn({ sentence, pills }: { sentence: string; pills: Array<Images | null> }) {
  return (
    <p className="stmt-t ink-in">
      {sentence.split(/(\[[12]\])/).map((part, i) => {
        const pill = /^\[([12])\]$/.exec(part);
        if (pill) {
          const img = pills[Number(pill[1]) - 1];
          // a space either side, whatever the owner typed around [1] / [2]
          return (
            <Fragment key={i}>
              {' '}
              {img && (
                <span className="pill w">
                  <img src={img.small} alt="" loading="lazy" />
                </span>
              )}{' '}
            </Fragment>
          );
        }
        return part.split(/(\s+)/).map((w, k) => (w.trim() ? <span key={`${i}-${k}`} className="w">{w}</span> : w));
      })}
    </p>
  );
}

function SaleStrip({ promos, button }: { promos: Home['promotions']; button: string }) {
  const { item, offer } = bestOffers(promos);
  if (!item && !offer) return null;
  return (
    <Link className="strip" to="/sale">
      {item && <span>Sale · {item.kind === 'percent' ? `up to ${item.value}% off` : `${money(item.value)} off selected pieces`}</span>}
      {offer && (
        <span>
          {money(offer.value)} off orders over {money(offer.minOrderCents)}
        </span>
      )}
      {button && (
        <span className="ul" style={{ backgroundSize: '100% 1px' }}>
          {button}
        </span>
      )}
    </Link>
  );
}

function Categories({ cats, copy }: { cats: Home['categories']; copy: Home['copy']['categories'] }) {
  const r = useRail();
  const top = cats.filter((c) => !c.parent_id && c.product_count > 0);
  if (!top.length) return null;
  return (
    <section className="sec-tight cats">
      <div className="wrap">
        <SectionHead eyebrow={copy.eyebrow} lines={titleLines(copy.title)} right={r.buttons('categories')} />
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
                {copy.linkLabel && (
                  <span className="cat-go">
                    {copy.linkLabel} <Icon name="arrow" />
                  </span>
                )}
              </div>
            </Link>
          );
        }),
      )}
      {r.bar}
    </section>
  );
}

function Featured({ items, copy }: { items: Home['featured']; copy: Home['copy']['featured'] }) {
  if (!items.length) return null;
  return (
    <section className="sec feat">
      <div className="wrap">
        <SectionHead eyebrow={copy.eyebrow} lines={titleLines(copy.title)} right={<span className="muted num">{pieces(items.length)}</span>} />
        <ProductGrid items={items} />
      </div>
    </section>
  );
}

function Banner({ b, delay, wide }: { b: Home['banners'][number]; delay: number; wide?: boolean }) {
  const body = (
    <>
      <Photo img={b.image} alt="" sizes={wide ? '100vw' : '(min-width: 860px) 50vw, 100vw'} ratio={wide ? 'r-21' : 'r-45'} rv="mask" className="zoom" style={{ '--d': `${delay}ms` } as CSSProperties} />
      <div className="ban-c" data-rv="" style={{ '--d': `${delay + 250}ms` } as CSSProperties}>
        {b.text && <p className="eyebrow">{b.text}</p>}
        <h3 className="d3">{titleLines(b.title)}</h3>
        {b.button_text && (
          <span className="btn btn-light btn-sm">
            {b.button_text} <Icon name="arrow" className="arr" />
          </span>
        )}
      </div>
    </>
  );
  return b.link_url ? (
    <Go className="ban zoom-host" to={b.link_url}>
      {body}
    </Go>
  ) : (
    <div className="ban zoom-host">{body}</div>
  );
}

function Banners({ items }: { items: Home['banners'] }) {
  if (!items.length) return null;
  return (
    <section className="sec-tight">
      <div className="wrap duo">
        {items.map((b, i) => (
          <div key={b.id} style={items.length % 2 && i === items.length - 1 ? { gridColumn: '1 / -1' } : undefined}>
            <Banner b={b} delay={(i % 2) * 120} wide={items.length % 2 === 1 && i === items.length - 1} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** Piece of the week: a dark section with its own buy box; the photo follows the chosen colour. */
function PieceOfWeek({ week }: { week: NonNullable<Home['pieceOfWeek']> }) {
  const p = week.product;
  const [colourId, setColourId] = useState<number | null>(() => startColour(p, week.colourId));
  const [guide, setGuide] = useState(false);
  const photoFor = (id: number | null) => p.photos.find((ph) => ph.colourId === id && ph.kind === 'lifestyle') ?? p.photos.find((ph) => ph.colourId === id) ?? p.photos[0];
  const colours = p.colours.length ? p.colours : [{ id: null as number | null, name: '', hex: '' }];
  // the owner's title for their chosen piece, else the product's name with its last word in italics
  const head = titleLines(week.title ?? p.title);
  const lead = week.text ?? p.description?.split('\n')[0];
  return (
    <section className="sec potw on-dark">
      <div className="wrap potw-in">
        <div className="potw-media">
          <div className="ph r-45" data-rv="mask" data-bb-media="">
            {week.photo ? (
              <Img img={week.photo.img} alt={week.photo.alt || p.title} sizes="(min-width: 860px) 45vw, 100vw" className="on" />
            ) : (
              colours.map((c) => {
                const ph = photoFor(c.id);
                return ph ? <Img key={c.id ?? 'none'} img={ph.urls} alt={`${p.title}${c.name ? ` in ${c.name}` : ''}`} sizes="(min-width: 860px) 45vw, 100vw" className={[ph.kind === 'lifestyle' ? '' : 'pack', c.id === colourId ? 'on' : ''].join(' ').trim() || undefined} /> : null;
              })
            )}
          </div>
          <div className="potw-seal" data-plx="0.06">
            <Seal size={124} />
          </div>
        </div>
        <div className="potw-body">
          {week.eyebrow && <Eyebrow>{week.eyebrow}</Eyebrow>}
          <h2 className="d2" data-rv="lines">
            <Lines lines={head} />
          </h2>
          {lead && (
            <p className="lead" data-rv="">
              {lead}
            </p>
          )}
          <div data-rv="" data-bb="">
            <BuyBox p={p} colourId={colourId} onColour={setColourId} dark onGuide={p.sizeGuide ? () => setGuide(true) : undefined} />
          </div>
          <Link className="lnk" data-rv="" to={`/products/${p.slug}`}>
            View full details <Icon name="arrow" />
          </Link>
        </div>
      </div>
      <SizeGuide p={p} open={guide} onClose={() => setGuide(false)} />
    </section>
  );
}

function Spotlight({ s }: { s: NonNullable<Home['spotlight']> }) {
  const c = s.category;
  // its own photo from the dashboard, else the category's
  const img = s.photo?.img ?? c.image ?? c.cover;
  return (
    <section className="sec spot">
      <div className="wrap spot-in">
        <Link className="spot-hero zoom-host" to={`/c/${c.slug}`}>
          <Photo img={img} alt={s.photo?.alt ?? ''} sizes="(min-width: 860px) 50vw, 100vw" ratio="" rv="mask" pack={!s.photo && !c.image} tile={false} className="zoom" />
          <div className="spot-c">
            {s.eyebrow && <p className="eyebrow">{s.eyebrow.replace(/\b1 pieces\b/g, '1 piece')}</p>}
            <h2 className="d2">{titleLines(c.name)}</h2>
            {c.blurb && <p>{c.blurb}</p>}
            {s.button && (
              <span className="btn btn-light">
                {s.button} <Icon name="arrow" className="arr" />
              </span>
            )}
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

/** A figure that counts up as it comes into view (a whole number), or stays as written (6XL). */
function Count({ value }: { value: string }) {
  const to = /^\d{1,6}$/.test(value) ? Number(value) : null;
  const ref = useRef<HTMLElement>(null);
  const [v, setV] = useState<string>(value);
  useEffect(() => {
    setV(value);
    const el = ref.current;
    if (to === null || !el || reduced() || !('IntersectionObserver' in window) || el.getBoundingClientRect().top < innerHeight) return;
    const from = to > 100 ? to - 40 : 0;
    setV(String(from));
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e!.isIntersecting) return;
        io.disconnect();
        const t0 = performance.now();
        const step = (t: number) => {
          const k = Math.min(1, (t - t0) / 1500);
          setV(String(Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)))));
          if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [to, value]);
  return (
    <dd ref={ref} className="num">
      {v}
    </dd>
  );
}

function Story({ copy }: { copy: Home['copy']['story'] }) {
  const { photo1, photo2 } = copy;
  const media = photo1 ?? photo2;
  return (
    <section className="sec her on-paper">
      <div className={`wrap her-in${media ? '' : ' no-media'}`}>
        {media && (
          <div className="her-media">
            <div className="ph r-32" data-rv="mask">
              <Img img={media.img} alt={media.alt} sizes="(min-width: 860px) 50vw, 100vw" plx={0.05} />
            </div>
            {photo1 && photo2 && (
              <div className="her-small" data-plx="0.1">
                <div className="ph r-45" data-rv="mask" style={{ '--d': '200ms' } as CSSProperties}>
                  <Img img={photo2.img} alt={photo2.alt} sizes="(min-width: 860px) 16vw, 30vw" />
                </div>
              </div>
            )}
          </div>
        )}
        <div className="her-body">
          {copy.eyebrow && <Eyebrow>{copy.eyebrow}</Eyebrow>}
          {copy.title && (
            <h2 className="d2" data-rv="lines">
              <Lines lines={titleLines(copy.title)} />
            </h2>
          )}
          {copy.text && (
            <p className="lead" data-rv="">
              {copy.text}
            </p>
          )}
          {copy.figures.length > 0 && (
            <dl className="her-stats" data-rv="">
              {copy.figures.map((f, i) => (
                <div key={i}>
                  <dt>{f.label}</dt>
                  <Count value={f.value} />
                </div>
              ))}
            </dl>
          )}
          {copy.button && (
            <div data-rv="">
              <Go to={copy.button.url} className="btn btn-out">
                {copy.button.icon === 'play' ? (
                  <>
                    <Icon name="play" className="fill" /> {copy.button.label}
                  </>
                ) : (
                  <>
                    {copy.button.label} <Icon name="arrow" className="arr" />
                  </>
                )}
              </Go>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/** The photos one track repeats so it is wider than any screen (a look is about 23vw with its gap): the same on the server and the browser. */
export const lookRepeats = (count: number) => Math.max(1, Math.ceil(110 / (Math.max(1, count) * 23)));

function Lookbook({ items, copy }: { items: Home['lookbook']; copy: Home['copy']['lookbook'] }) {
  const [paused, togglePause] = useMarqueePause();
  if (items.length < 4) return null;
  const reps = lookRepeats(items.length);
  // the first set is the real links; every repeat and the whole second track are for the eye only
  const row = (copied: boolean): ReactNode =>
    Array.from({ length: reps }, (_, rep) =>
      items.map((l) => {
        const extra = copied || rep > 0;
        return (
          <Link key={`${rep}-${l.id}`} className="look" to={`/products/${l.product.slug}`} tabIndex={extra ? -1 : undefined} aria-hidden={extra || undefined}>
            {/* the visible label names the link, so the photo says nothing more */}
            <Photo img={l.image} alt="" sizes="(min-width: 860px) 21vw, 60vw" ratio="r-34" />
            <span className="look-l">
              <span>{l.product.title}</span>
              <span className="num">{money(l.product.priceCents)}</span>
            </span>
          </Link>
        );
      }),
    );
  return (
    <section className="sec looks">
      <div className="wrap">
        <SectionHead eyebrow={copy.eyebrow} lines={titleLines(copy.title)} right={copy.hint ? <span className="muted">{copy.hint}</span> : undefined} />
      </div>
      <div className={`mq looks-mq${paused ? ' is-paused' : ''}`} data-rv="fade">
        <div className="mq-track">{row(false)}</div>
        <div className="mq-track" aria-hidden>
          {row(true)}
        </div>
        <MarqueePause paused={paused} onToggle={togglePause} label="the lookbook" />
      </div>
    </section>
  );
}

function Services({ items }: { items: Home['copy']['services'] }) {
  if (!items.length) return null;
  return (
    <section className="sec-tight svc">
      <div className="wrap svc-in" style={{ '--n': items.length } as CSSProperties}>
        {items.map((s, i) => (
          <div key={i} className="svc-i" data-rv="" style={{ '--d': `${i * 90}ms` } as CSSProperties}>
            <Icon name={s.icon as IconName} />
            <p className="d4">{s.title}</p>
            {s.text && <p className="muted">{s.text}</p>}
          </div>
        ))}
      </div>
    </section>
  );
}

function Statement({ copy }: { copy: Home['copy']['statement'] }) {
  if (!copy.sentence) return null;
  return (
    <section className="sec stmt">
      <div className="wrap">
        {copy.eyebrow && <Eyebrow>{copy.eyebrow}</Eyebrow>}
        <InkIn sentence={copy.sentence} pills={[copy.pill1, copy.pill2]} />
        {(copy.link || copy.signature) && (
          <div className="stmt-f" data-rv="">
            {copy.link && (
              <Go className="lnk" to={copy.link.url}>
                {copy.link.label} <Icon name="arrow" />
              </Go>
            )}
            {copy.signature && <span className="muted">{copy.signature}</span>}
          </div>
        )}
      </div>
    </section>
  );
}

export default function HomePage() {
  const home = useHome();
  const h = home.data;
  useSeo(h?.seo.title ?? '', h?.seo.description ?? '', h?.seo.title);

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

  const sections: Record<SectionId, () => ReactNode> = {
    sale: () => <SaleStrip promos={h.promotions} button={h.copy.sale.button} />,
    categories: () => <Categories cats={h.categories} copy={h.copy.categories} />,
    featured: () => <Featured items={h.featured} copy={h.copy.featured} />,
    banners: () => <Banners items={h.banners} />,
    week: () => h.pieceOfWeek && <PieceOfWeek week={h.pieceOfWeek} />,
    spotlight: () => h.spotlight && <Spotlight s={h.spotlight} />,
    story: () => <Story copy={h.copy.story} />,
    lookbook: () => <Lookbook items={h.lookbook} copy={h.copy.lookbook} />,
    services: () => <Services items={h.copy.services} />,
    statement: () => <Statement copy={h.copy.statement} />,
  };
  return (
    <>
      <Hero slides={h.slides} hero={h.hero} title={h.seo.title} />
      <div className="sheet">
        {h.sections.map((id) => (
          <Fragment key={id}>{sections[id]?.()}</Fragment>
        ))}
      </div>
    </>
  );
}
