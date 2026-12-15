import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { MAX_HERO_SLIDES, type Home } from '../../data/types.ts';
import { cx, timeLeft } from '../../lib/format.ts';
import { DEFAULT_STORE_NAME } from '../../lib/seo.ts';
import { reduced } from '../../motion/motion.ts';
import { Icon, Img, Lines, plainTitle, Seal, titleLines } from '../../ui/kit.tsx';
import { isFirstPageShown } from '../../ui/first-page.ts';

/** The title's size class by its length, so a long title shrinks instead of overflowing the banner (P7.18). */
export const titleSize = (plain: string) => (plain.length > 90 ? 'd3' : plain.length > 40 ? 'd2' : 'd1');

type Slide = { key: string; h: ReactNode[]; short: string; text: string | null; button: string | null; to: string | null; more?: { label: string; to: string }; countdown?: string | null; startsAt?: string | null; image?: Home['slides'][number]['image'] };

/** Countdown that ticks every minute. */
function Countdown({ to, from }: { to: string; from?: string | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
  // a sale that has not started yet counts down to its start (the API sends the end only while it runs)
  const starts = from ? timeLeft(from) : null;
  const left = starts ?? timeLeft(to);
  return left ? (
    <span className="cd" suppressHydrationWarning>
      <Icon name="clock" /> {starts ? 'Starts in' : 'Ends in'} {left}
    </span>
  ) : null;
}

function Go({ to, className, tabIndex, children }: { to: string; className: string; tabIndex: number; children: ReactNode }) {
  // anything that is not a store path (https, wa.me, tel:, mailto:) leaves the router
  return !to.startsWith('/') ? (
    <a href={to} className={className} tabIndex={tabIndex}>
      {children}
    </a>
  ) : (
    <Link to={to} className={className} tabIndex={tabIndex}>
      {children}
    </Link>
  );
}

/**
 * The home banner: the banner video (or the slide photos) behind the store's slides, shown as
 * headlines one after another. The page then rises over it like a sheet (styles/pages.css .hero).
 * Everything in it is set in the dashboard (docs/home-dynamic-plan.md).
 */
export function Hero({ slides: apiSlides, hero: h, title }: { slides: Home['slides']; hero: Home['hero']; title?: string }) {
  const slides: Slide[] = apiSlides
    .map((s) => ({ key: String(s.id), h: titleLines(s.title), short: plainTitle(s.title), text: s.text, button: s.button_text, to: s.link_url, more: s.more ?? undefined, countdown: s.countdown_to ?? s.countdown_from, startsAt: s.countdown_to ? null : s.countdown_from, image: s.image }))
    .slice(0, MAX_HERO_SLIDES);
  const video = h.video;
  // the still shown before (and instead of) the video: its own, else the first slide's photo
  const poster = h.poster ?? slides[0]?.image ?? null;
  const n = slides.length;
  // the server draws the first headline in place; a visit from another page brings it in
  const [cur, setCur] = useState(() => (isFirstPageShown() ? -1 : 0));
  const [round, setRound] = useState(0);
  const [held, setHeld] = useState(false);
  const [film, setFilm] = useState(false);
  const hero = useRef<HTMLElement>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const still = useRef(false);
  // keyboard focus anywhere in the banner holds the rotation, so the slide a visitor is on never leaves them
  const focused = useRef(false);

  // the slide on screen, readable from timers (a tab chosen early wins over the first-slide timer)
  const curRef = useRef(cur);
  const show = (i: number) => {
    curRef.current = i;
    setCur(i);
    setRound((r) => r + 1);
  };

  useEffect(() => {
    still.current = reduced();
    // the film only where it can play smoothly (not for reduced motion, Save-Data or a slow
    // connection), and only once the page has loaded: the poster is the first thing on screen,
    // and the film must not compete with it and the page's code for a phone's bandwidth
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    const slow = conn?.saveData || /(^|-)2g|3g/.test(conn?.effectiveType ?? '');
    let filmTimer: ReturnType<typeof setTimeout> | undefined;
    const startFilm = () => (filmTimer = setTimeout(() => setFilm(true), 600));
    if (video && !still.current && !slow) {
      if (document.readyState === 'complete') startFilm();
      else addEventListener('load', startFilm, { once: true });
    }
    const stopFilm = () => {
      clearTimeout(filmTimer);
      removeEventListener('load', startFilm);
    };
    const intro = document.getElementById('intro');
    if (cur === -1 || intro?.classList.contains('play')) {
      curRef.current = -1;
      setCur(-1);
      const t = setTimeout(() => curRef.current === -1 && show(0), intro?.classList.contains('play') ? 1500 : 120);
      return () => {
        clearTimeout(t);
        stopFilm();
      };
    }
    return stopFilm;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the film stops decoding once the page has risen over it
  useEffect(() => {
    if (!film) return;
    let raf = 0;
    const check = () => {
      raf = 0;
      const v = vid.current;
      const h = hero.current;
      if (!v || !h) return;
      const covered = window.scrollY > h.offsetHeight * 0.9;
      if (covered && !v.paused) {
        v.pause();
        v.dataset.auto = '1';
      } else if (!covered && v.dataset.auto && !held) {
        void v.play().catch(() => {});
        delete v.dataset.auto;
      }
    };
    const f = () => (raf ||= requestAnimationFrame(check));
    addEventListener('scroll', f, { passive: true });
    return () => {
      removeEventListener('scroll', f);
      cancelAnimationFrame(raf);
    };
  }, [film, held]);

  const toggle = () => {
    const v = vid.current;
    const off = !held;
    setHeld(off);
    if (v) {
      if (off) v.pause();
      else void v.play().catch(() => {});
    }
  };

  const shownImage = slides[Math.max(0, cur)]?.image ?? slides.find((s) => s.image)?.image;
  return (
    <section
      ref={hero}
      className={cx('hero', held && 'is-held', !(video ? poster : shownImage) && 'hero-plain')}
      aria-roledescription="carousel"
      aria-label="Highlights"
      onFocus={() => (focused.current = true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) focused.current = false;
      }}
    >
      <div className="hero-media">
        {video ? (
          <>
            {/* the still is the first thing on screen; the video takes over once it plays */}
            {poster && <Img img={poster} alt="" sizes="100vw" priority className="on" style={{ objectPosition: '50% 28%' }} />}
            {film && <video ref={vid} autoPlay muted loop playsInline preload="auto" poster={poster?.large} src={video.url} aria-hidden tabIndex={-1} />}
          </>
        ) : (
          slides.map((s, i) => (s.image ? <Img key={s.key} img={s.image} alt="" sizes="100vw" priority={i === 0} className={cx((i === Math.max(0, cur) || (cur === -1 && i === 0)) && 'on')} /> : null))
        )}
      </div>
      <div className="hero-shade" />
      <div className="hero-in wrap">
        <div className="hero-copy">
          {/* the page's one heading level 1 does not rotate with the slides, whose titles are level 2 */}
          <h1 className="sr">{title || DEFAULT_STORE_NAME}</h1>
          {h.eyebrow && <p className="eyebrow hero-eye">{h.eyebrow}</p>}
          <div className="hero-slides">
            {slides.map((s, i) => {
              const on = i === cur;
              return (
                <div key={s.key} className={cx('hs', on && 'on')} role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${n}`} aria-hidden={!on}>
                  {s.countdown && <Countdown to={s.countdown} from={s.startsAt} />}
                  <h2 className={titleSize(s.short)}>
                    <Lines lines={s.h} />
                  </h2>
                  {s.text && <p className="hero-t">{s.text}</p>}
                  <div className="hero-cta">
                    {s.button && s.to && (
                      <Go to={s.to} className="btn btn-light btn-lg" tabIndex={on ? 0 : -1}>
                        {s.button} <Icon name="arrow" className="arr" />
                      </Go>
                    )}
                    {s.more && (
                      <Go to={s.more.to} className="btn btn-ghost-light btn-lg" tabIndex={on ? 0 : -1}>
                        {s.more.label}
                      </Go>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        {h.showSeal && (
          <div className="hero-seal">
            <Seal size={148} />
          </div>
        )}
      </div>
      <div className="hero-foot wrap">
        {n > 1 && (
          <div className="hero-tabs">
            {slides.map((s, i) => (
              <button key={s.key} type="button" className={cx('ht', i === cur && 'on')} onClick={() => show(i)} aria-current={i === cur}>
                {/* named by what it shows ("Show slide 02 Jackets for winter") */}
                <span className="sr">Show slide </span>
                <span className="ht-n num">0{i + 1}</span>
                <span className="ht-t">{s.short}</span>
                <i className="ht-bar">
                  <b key={i === cur ? round : 'idle'} onAnimationEnd={() => !still.current && !focused.current && i === cur && show((i + 1) % n)} />
                </i>
              </button>
            ))}
          </div>
        )}
        {(film || n > 1) && (
          <button type="button" className="hero-pause" onClick={toggle} aria-label={held ? 'Play the banner' : 'Pause the banner'} aria-pressed={held}>
            <Icon name={held ? 'play' : 'pause'} />
          </button>
        )}
      </div>
    </section>
  );
}
