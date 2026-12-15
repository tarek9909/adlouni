import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { ApiError, errorText } from '../../data/api.ts';
import { PageLink } from '../../app/PageLink.tsx';
import { useProduct } from '../../data/queries.ts';
import type { Product } from '../../data/types.ts';
import { timeLeft } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { ButtonLink, Crumbs, ErrorBox, Eyebrow, Icon, Img, Lines, Price, SectionHead, Skeleton } from '../../ui/kit.tsx';
import { DrawerFrame, Layer } from '../../ui/Layer.tsx';
import { ProductGrid } from '../../ui/ProductCard.tsx';
import { BuyBox, colourOptions, startColour, type BuyBoxHandle } from './BuyBox.tsx';
import '../../styles/routes/product.css';

export default function ProductPage() {
  const { slug = '' } = useParams();
  const { search } = useLocation();
  const q = useProduct(slug);
  if (q.isLoading) return <ProductSkeleton />;
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <div className="wrap empty empty-page">
        <p className="eyebrow">Not on the rail</p>
        <h1 className="d2">
          This piece is no longer <em>available</em>
        </h1>
        <p className="muted">It may have sold out or been taken down.</p>
        <ButtonLink to="/">
          Back to the shop <Icon name="arrow" className="arr" />
        </ButtonLink>
      </div>
    );
  // the error page is for when there is nothing to show; a failed refresh keeps the piece (audit P2.1)
  if (!q.data) return <ErrorBox message={errorText(q.error)} onRetry={() => q.refetch()} />;
  // an old address of a renamed product answers with the product: show it under its current address (audit P9.2)
  if (q.data.slug && q.data.slug !== slug) return <Navigate to={`/products/${q.data.slug}${search}`} replace />;
  return (
    <>
      {q.isError && (
        <p className="hint wrap" role="status" style={{ paddingBlock: 8 }}>
          Couldn’t refresh, retrying…
        </p>
      )}
      <View key={q.data.id} p={q.data} />
    </>
  );
}

function ProductSkeleton() {
  return (
    <div className="wrap">
      <div className="crumb">
        <Skeleton className="sk-line" style={{ width: 220 }} />
      </div>
      <div className="pp-in">
        <Skeleton style={{ aspectRatio: '4 / 5' }} />
        <div className="pp-panel">
          <Skeleton className="sk-line" style={{ width: '30%' }} />
          <Skeleton style={{ height: 56, width: '80%' }} />
          <Skeleton style={{ height: 80 }} />
          <Skeleton style={{ height: 58 }} />
        </div>
      </div>
    </div>
  );
}

type Shot = { key: string; img: Product['photos'][number]['urls']; pack: boolean; colour: number | null; other?: { name: string; hex: string } };

/** The chosen colour's product shots, then its lifestyle photos, then one photo per other colour. */
function shotsFor(p: Product, colourId: number | null): Shot[] {
  const mine = (ph: Product['photos'][number]) => ph.colourId === colourId || ph.colourId === null;
  const own = p.photos.filter(mine);
  const base = own.length ? own : p.photos;
  const list: Shot[] = [
    ...base.filter((ph) => ph.kind !== 'lifestyle').map((ph) => ({ key: `p${ph.id}`, img: ph.urls, pack: true, colour: ph.colourId })),
    ...base.filter((ph) => ph.kind === 'lifestyle').map((ph) => ({ key: `l${ph.id}`, img: ph.urls, pack: false, colour: ph.colourId })),
  ];
  if (own.length)
    for (const c of p.colours) {
      if (c.id === colourId) continue;
      const ph = p.photos.find((x) => x.colourId === c.id && x.kind !== 'lifestyle') ?? p.photos.find((x) => x.colourId === c.id);
      if (ph) list.push({ key: `o${ph.id}`, img: ph.urls, pack: ph.kind !== 'lifestyle', colour: c.id, other: { name: c.name, hex: c.hex } });
    }
  return list;
}

function Zoom({ shots, start, title, onClose }: { shots: Shot[]; start: number; title: string; onClose: () => void }) {
  const [i, setI] = useState(start);
  const n = shots.length;
  const s = shots[i]!;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setI((x) => (x + 1) % n);
      if (e.key === 'ArrowLeft') setI((x) => (x - 1 + n) % n);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [n]);
  return (
    <div className="zm">
      <div className="zm-top">
        <span className="num">
          {i + 1} / {n}
        </span>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close zoom" data-autofocus>
          <Icon name="close" />
        </button>
      </div>
      <div className="zm-stage">
        <img key={s.key} src={s.img.large} alt={title} />
        {n > 1 && (
          <>
            <button type="button" className="round zm-p" onClick={() => setI((i - 1 + n) % n)} aria-label="Previous photo">
              <Icon name="arrow-l" />
            </button>
            <button type="button" className="round zm-n" onClick={() => setI((i + 1) % n)} aria-label="Next photo">
              <Icon name="arrow" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function Gallery({ p, colourId, onColour }: { p: Product; colourId: number | null; onColour: (id: number | null) => void }) {
  const shots = useMemo(() => shotsFor(p, colourId), [p, colourId]);
  const own = shots.filter((s) => !s.other);
  const [cur, setCur] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setCur(0);
  }, [colourId]);
  const main = own[Math.min(cur, own.length - 1)];
  const colourName = p.colours.find((c) => c.id === colourId)?.name;
  if (!main) return <div className="pp-gal"><div className="pp-main ph ph-tile" /></div>;
  return (
    <div className="pp-gal">
      <div className="pp-thumbs" role="group" aria-label="Photos">
        {shots.map((s, i) => (
          <button
            key={s.key}
            type="button"
            className={`ph ph-tile${!s.other && i === cur ? ' on' : ''}`}
            aria-label={s.other ? `Show ${s.other.name}` : `Photo ${i + 1}`}
            aria-current={!s.other && i === cur}
            onClick={() => (s.other ? onColour(s.colour) : setCur(i))}
          >
            <Img img={s.img} alt="" sizes="84px" className={s.pack ? 'pack' : undefined} />
            {s.other && <i style={{ background: s.other.hex }} />}
          </button>
        ))}
      </div>
      <button type="button" className="pp-main ph ph-tile" onClick={() => setZoom(Math.min(cur, own.length - 1))} aria-label={`Zoom photo ${Math.min(cur, own.length - 1) + 1} / ${own.length}`}>
        <Img key={main.key} img={main.img} alt={`${p.title}${colourName ? ` in ${colourName}` : ''}`} sizes="(min-width: 861px) 50vw, 100vw" priority className={main.pack ? 'pack' : undefined} style={{ viewTransitionName: 'pimg' }} />
        <span className="pp-zoom">
          <Icon name="expand" />
        </span>
        <span className="pp-n num">
          {Math.min(cur, own.length - 1) + 1} / {own.length}
        </span>
      </button>
      <Layer open={zoom !== null} onClose={() => setZoom(null)} side="center" label="Photo zoom">
        {zoom !== null && <Zoom shots={own} start={zoom} title={p.title} onClose={() => setZoom(null)} />}
      </Layer>
    </div>
  );
}

function SizeGuide({ p, open, onClose }: { p: Product; open: boolean; onClose: () => void }) {
  const g = p.sizeGuide;
  if (!g) return null;
  return (
    <Layer open={open} onClose={onClose} side="right" label="Size guide">
      <DrawerFrame title="Size guide" onClose={onClose} closeLabel="Close size guide" bodyClass="sg">
        <p className="muted">
          {p.title} · {g.name}
        </p>
        <div className="sg-scroll">
          <table className="sg-t">
            <thead>
              <tr>
                <th>Size</th>
                {g.table.columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {g.table.rows.map((r) => (
                <tr key={r.size}>
                  <th>{r.size}</th>
                  {r.values.map((v, i) => (
                    <td key={i} className="num">
                      {v || '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {g.notes && (
          <p className="sg-n">
            <Icon name="ruler" />
            <span>{g.notes}</span>
          </p>
        )}
      </DrawerFrame>
    </Layer>
  );
}

function View({ p }: { p: Product }) {
  useSeo(p.title, p.description);
  const [colourId, setColourId] = useState<number | null>(() => startColour(p));
  const [guide, setGuide] = useState(false);
  const box = useRef<BuyBoxHandle>(null);
  const buyRef = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState(false);
  const soldOutAll = !p.availability.some((a) => a.inStock);
  const ends = timeLeft(p.promotionEndsAt);
  const opts = colourOptions(p);
  const life = p.photos.filter((ph) => ph.kind === 'lifestyle');
  const lifeNames = [...new Set(life.map((ph) => p.colours.find((c) => c.id === ph.colourId)?.name).filter(Boolean))];
  const first = p.sizes[0]?.label;
  const last = p.sizes[p.sizes.length - 1]?.label;

  // on phones the bar keeps Add to cart in reach whenever the main button is off screen
  useEffect(() => {
    const el = buyRef.current?.querySelector('.bb-buy');
    if (!el || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(([e]) => setBar(!e!.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div className="pp">
      <div className="wrap">
        <Crumbs items={[...(p.category ? [{ to: `/c/${p.category.slug}`, label: p.category.name }] : []), { label: p.title }]} />
        <div className="pp-in">
          <Gallery p={p} colourId={colourId} onColour={setColourId} />
          <div className="pp-panel" ref={buyRef}>
            {p.category && <Eyebrow rv={false}>{p.category.name}</Eyebrow>}
            <h1 className="d2 pp-title">{p.title}</h1>
            {p.description && <p className="lead pp-desc">{p.description.split('\n')[0]}</p>}
            {ends && (
              <p className="pp-sale" suppressHydrationWarning>
                <Icon name="clock" /> Sale ends in {ends}
              </p>
            )}
            <BuyBox ref={box} p={p} colourId={colourId} onColour={setColourId} full onGuide={p.sizeGuide ? () => setGuide(true) : undefined} />
            <ul className="pp-notes">
              <li>
                <Icon name="truck" />
                Delivery across Lebanon · pay cash on delivery
              </li>
              <li>
                <Icon name="swap" />
                Wrong size? Exchanges are easy.
              </li>
              <li>
                <Icon name="user" />
                No account needed: order with your name and phone.
              </li>
            </ul>
            <div className="pp-acc">
              <details className="acc" open>
                <summary>
                  Description <Icon name="plus" />
                </summary>
                <div className="acc-body">
                  {p.description && <p style={{ whiteSpace: 'pre-line' }}>{p.description}</p>}
                  <p className="pp-spec">
                    {p.colours.length > 0 && `Colours: ${opts.map((c) => c.name).filter(Boolean).join(', ')}. `}
                    {first && `Sizes: ${first === last ? first : `${first} to ${last}`}.`}
                  </p>
                </div>
              </details>
              {p.fabricCare && (
                <details className="acc">
                  <summary>
                    Fabric &amp; care <Icon name="plus" />
                  </summary>
                  <div className="acc-body">
                    <p style={{ whiteSpace: 'pre-line' }}>{p.fabricCare}</p>
                  </div>
                </details>
              )}
              <details className="acc">
                <summary>
                  Delivery <Icon name="plus" />
                </summary>
                <div className="acc-body">
                  <p>
                    We deliver across Lebanon. The fee depends on your region and is shown at checkout. Pay in cash when your order arrives.{' '}
                    <PageLink slug="delivery" className="ul">
                      More about delivery
                    </PageLink>
                  </p>
                </div>
              </details>
              <details className="acc">
                <summary>
                  Returns and exchanges <Icon name="plus" />
                </summary>
                <div className="acc-body">
                  <p>
                    Wrong size? We swap it.{' '}
                    <PageLink slug="returns" className="ul">
                      Our exchange policy
                    </PageLink>
                  </p>
                </div>
              </details>
            </div>
          </div>
        </div>
      </div>

      {life.length > 0 && (
        <section className="sec pp-life">
          <div className="wrap pp-life-in">
            <div className="pp-life-t">
              <Eyebrow>On the body</Eyebrow>
              <h2 className="d2" data-rv="lines">
                <Lines
                  lines={[
                    <>
                      Worn <em>well</em>
                    </>,
                  ]}
                />
              </h2>
              <p className="lead" data-rv="">
                {p.title}
                {lifeNames.length ? ` in ${lifeNames.join(', ')}` : ''}.
              </p>
            </div>
            <div className={`pp-life-g n${Math.min(life.length, 3)}`}>
              {life.slice(0, 3).map((ph, i) => (
                <div key={ph.id} className="ph r-45" data-rv="mask" style={{ '--d': `${i * 140}ms` } as CSSProperties}>
                  <Img img={ph.urls} alt={`${p.title}, worn`} sizes="(min-width: 861px) 22vw, 50vw" />
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {p.related.length > 0 && (
        <section className="sec pp-rel">
          <div className="wrap">
            <SectionHead
              eyebrow={p.category ? `More ${p.category.name.toLowerCase()}` : 'More pieces'}
              lines={[
                <>
                  You may also <em>like</em>
                </>,
              ]}
              right={
                p.category && (
                  <Link className="lnk" to={`/c/${p.category.slug}`}>
                    View all <Icon name="arrow" />
                  </Link>
                )
              }
            />
            <ProductGrid items={p.related} />
          </div>
        </section>
      )}

      {!soldOutAll && (
        <div className={`pp-bar${bar ? ' show' : ''}`} aria-hidden={!bar}>
          <div className="pp-bar-t">
            <span>{p.title}</span>
            <Price cents={p.priceCents} was={p.originalPriceCents} />
          </div>
          <button type="button" className="btn" tabIndex={bar ? 0 : -1} onClick={() => box.current?.add()}>
            Add to cart
          </button>
        </div>
      )}
      <SizeGuide p={p} open={guide} onClose={() => setGuide(false)} />
    </div>
  );
}
