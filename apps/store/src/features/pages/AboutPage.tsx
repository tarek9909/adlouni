import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useLocation } from 'react-router';
import { hasPage } from '../../app/links.ts';
import { useConfig } from '../../data/queries.ts';
import { cx } from '../../lib/format.ts';
import { useSeo } from '../../lib/seo.ts';
import { ButtonLink, Eyebrow, Icon, Lines, Seal, SectionHead } from '../../ui/kit.tsx';

const CHAPTERS = [
  ['/brand/shopfront.jpg', 'The Adlouni shopfront at night', 'One shopfront', ['It began with ', <em key="e">one shopfront</em>], 'Hajj Samer Adlouni opened the business in Saida. It was never just a profession. It was a craft he carried with him, and it became known across Saida and its surroundings.'],
  ['/brand/tape.jpg', 'A tape measure held against dark cloth', 'The craft', ['Every piece, ', <em key="e">its due</em>], 'A tape measure, a careful fold, the right size found before you ask. As Hajj Samer says, each piece is given its due. With the love of the people, the house grew.'],
  ['/brand/father-son.jpg', 'Hajj Samer and one of his sons in the shop, arms crossed, smiling', 'Father and sons', ['Tradition, ', <em key="e">worn today</em>], 'His sons work beside him and bring their own trades to the counter. Together they combine traditional trade with modern fashion.'],
] as const;
const VALUES = [
  ['Heritage', 'Nearly five decades of trust.'],
  ['Craft', 'Every piece given its due.'],
  ['Family', 'From the eldest to the youngest.'],
  ['Modern', 'Traditional values, current style.'],
];

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** The family film with its own quiet controls (styles/pages.css .film). */
function Film() {
  const v = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [t, setT] = useState({ now: 0, k: 0 });
  const toggle = () => {
    const el = v.current;
    if (!el) return;
    setStarted(true);
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  };
  return (
    <div className={cx('film', started && 'is-started', playing && 'is-playing')}>
      <video
        ref={v}
        playsInline
        preload="metadata"
        poster="/video/about-poster.jpg"
        src="/video/about.mp4"
        onClick={toggle}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          setT({ now: el.currentTime, k: el.duration ? el.currentTime / el.duration : 0 });
        }}
        aria-label="The Adlouni family film"
      />
      <button type="button" className="film-play" onClick={toggle} aria-label="Play the film">
        <Icon name="play" />
      </button>
      <div className="film-bar">
        <button type="button" className="icon-btn" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        <div
          className="film-line"
          role="slider"
          tabIndex={0}
          aria-label="Position in the film"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(t.k * 100)}
          aria-valuetext={fmt(t.now)}
          onClick={(e) => {
            const el = v.current;
            const r = e.currentTarget.getBoundingClientRect();
            if (el?.duration) el.currentTime = ((e.clientX - r.left) / r.width) * el.duration;
          }}
          onKeyDown={(e) => {
            const el = v.current;
            if (!el) return;
            if (e.key === 'ArrowRight') el.currentTime += 5;
            if (e.key === 'ArrowLeft') el.currentTime -= 5;
          }}
        >
          <i style={{ transform: `scaleX(${t.k})` }} />
        </div>
        <span className="num">{fmt(t.now)}</span>
        <button
          type="button"
          className="icon-btn"
          onClick={() => {
            if (v.current) v.current.muted = !muted;
            setMuted(!muted);
          }}
          aria-label={muted ? 'Unmute' : 'Mute'}
        >
          <Icon name={muted ? 'mute' : 'sound'} />
        </button>
      </div>
    </div>
  );
}

export default function AboutPage() {
  const cfg = useConfig();
  const loc = useLocation();
  useSeo('About us', 'A family menswear house in Saida since 1977, dressing every generation: children, youth and men.');
  const branches = cfg.data?.branches ?? [];
  const firstCat = cfg.data?.categories.find((c) => !c.parent_id);
  // /about#film and /about#branches land on their section once the page is drawn
  useEffect(() => {
    if (!loc.hash) return;
    const t = setTimeout(() => document.getElementById(loc.hash.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
    return () => clearTimeout(t);
  }, [loc.hash]);
  return (
    <div className="ab">
      <section className="ab-hero">
        <div className="wrap ab-hero-in">
          <div className="ab-hero-t">
            <Eyebrow>Our story · Saida · Since 1977</Eyebrow>
            <h1 className="d1" data-rv="lines">
              <Lines lines={['Dressed by', <em key="f">family.</em>]} />
            </h1>
            <p className="lead" data-rv="" style={{ '--d': '200ms' } as CSSProperties}>
              A family menswear house, dressing every generation. Hajj Samer’s house welcomes children, youth and men: the entire family.
            </p>
          </div>
          <div className="ab-hero-m">
            <div className="ph r-32" data-rv="mask">
              <img src="/brand/family.jpg" alt="Hajj Samer Adlouni seated in the shop, with his three sons standing behind him" data-plx="0.05" fetchPriority="high" />
            </div>
            <div className="ab-seal" data-plx="0.1">
              <Seal size={128} />
            </div>
          </div>
        </div>
      </section>

      <section className="sec ab-film on-dark" id="film" style={{ scrollMarginTop: 40 }}>
        <div className="wrap ab-film-in">
          <Film />
          <div className="ab-film-t">
            <Eyebrow>The film · 1 minute</Eyebrow>
            <h2 className="d2" data-rv="lines">
              <Lines lines={['A story that', <em key="w">can’t be written.</em>]} />
            </h2>
            <p className="lead" data-rv="">
              Father and sons tell it themselves, in the shop where it happened. In Arabic, with English subtitles.
            </p>
            <blockquote className="ab-q" data-rv="">
              <p>“From the eldest to the youngest.”</p>
              <footer>The Adlouni family</footer>
            </blockquote>
          </div>
        </div>
      </section>

      <section className="sec ab-ch">
        <div className="wrap">
          {CHAPTERS.map(([src, alt, eye, h, text], i) => (
            <article key={src} className={cx('ch', i % 2 === 1 && 'ch-r')}>
              <div className="ch-m">
                <div className="ph r-45" data-rv="mask">
                  <img src={src} alt={alt} loading="lazy" data-plx="0.04" />
                </div>
                <span className="ch-n num" aria-hidden>
                  0{i + 1}
                </span>
              </div>
              <div className="ch-t">
                <Eyebrow>{eye}</Eyebrow>
                <h2 className="d2" data-rv="lines">
                  <Lines lines={[<>{h}</>]} />
                </h2>
                <p className="lead" data-rv="">
                  {text}
                </p>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="sec-tight ab-val on-paper">
        <div className="wrap">
          <SectionHead
            eyebrow="What we stand for"
            lines={[
              <>
                Four words, <em>one house</em>
              </>,
            ]}
          />
          <div className="ab-vals">
            {VALUES.map(([t, d], i) => (
              <div key={t} className="ab-v" data-rv="" style={{ '--d': `${i * 90}ms` } as CSSProperties}>
                <span className="num">0{i + 1}</span>
                <p className="d3">{t}</p>
                <p className="muted">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="sec ab-br" id="branches" style={{ scrollMarginTop: 40 }}>
        <div className="wrap">
          {branches.length > 0 && (
            <>
              <SectionHead
                eyebrow="Visit us"
                lines={[
                  branches.length === 1 ? (
                    <>
                      One shop, <em>one welcome</em>
                    </>
                  ) : (
                    <>
                      {branches.length === 2 ? 'Two' : branches.length === 3 ? 'Three' : branches.length} branches, <em>one welcome</em>
                    </>
                  ),
                ]}
                right={<span className="muted">Come try it on.</span>}
              />
              <div className="ab-brs">
                {branches.map((b, i) => (
                  <div key={b.name + i} className="ab-b" data-rv="" style={{ '--d': `${i * 90}ms` } as CSSProperties}>
                    <Icon name="pin" />
                    <p className="d4">{b.name}</p>
                    <p className="muted">{b.address}</p>
                    {b.hours && <p className="muted">{b.hours}</p>}
                    {b.mapUrl && (
                      <a className="lnk" href={b.mapUrl} target="_blank" rel="noreferrer">
                        Directions <Icon name="arrow" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="ab-cta" data-rv="">
            <ButtonLink to={firstCat ? `/c/${firstCat.slug}` : '/'} size="lg">
              Shop the store <Icon name="arrow" className="arr" />
            </ButtonLink>
            {hasPage(cfg.data, 'contact') && (
              <ButtonLink to="/pages/contact" variant="outline" size="lg">
                Contact us
              </ButtonLink>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
