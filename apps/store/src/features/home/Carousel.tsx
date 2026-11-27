import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { Home } from '../../data/types.ts';
import { cx, timeLeft } from '../../lib/format.ts';
import { Icon } from '../../ui/kit.tsx';

type Slide = Home['slides'][number];
const AUTOPLAY_MS = 6000;
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Countdown that ticks every minute (no per-second re-renders). */
function Countdown({ to }: { to: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
  const left = timeLeft(to);
  return left ? <span suppressHydrationWarning className="inline-block rounded-full bg-ink px-3 py-1 text-[12px] font-medium tracking-wide text-cream uppercase">Ends in {left}</span> : null;
}

/**
 * Home carousel: cross-fade with a GSAP text reveal, swipe on touch, arrows and dots,
 * autoplay every 6 s that pauses on hover, touch, focus, hidden tab and reduced motion.
 */
export function Carousel({ slides }: { slides: Slide[] }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const textRefs = useRef<(HTMLDivElement | null)[]>([]);
  const touch = useRef<number | null>(null);
  const n = slides.length;
  const go = useCallback((to: number) => setI(((to % n) + n) % n), [n]);

  useEffect(() => {
    if (n < 2 || paused || reduced()) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') setI((x) => (x + 1) % n);
    }, AUTOPLAY_MS);
    return () => clearInterval(t);
  }, [n, paused]);

  // the first slide's text rises in with CSS (slide-in-children), so nothing heavy runs while the
  // page and its main photo are first drawn; GSAP loads at the first change of slide and animates
  // the text of each slide that appears after that
  const moved = useRef(false);
  useEffect(() => {
    if (reduced()) return;
    if (!moved.current) {
      moved.current = true;
      return;
    }
    const el = textRefs.current[i];
    if (!el) return;
    let cancelled = false;
    void import('gsap').then(({ gsap }) => {
      if (cancelled) return;
      gsap.fromTo(el.children, { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.7, ease: 'power3.out', stagger: 0.08 });
    });
    return () => {
      cancelled = true;
    };
  }, [i]);

  if (!n) return null;
  return (
    <section
      className="relative isolate overflow-hidden bg-soft"
      aria-roledescription="carousel"
      aria-label="Highlights"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onTouchStart={(e) => {
        touch.current = e.touches[0]!.clientX;
        setPaused(true);
      }}
      onTouchEnd={(e) => {
        const start = touch.current;
        touch.current = null;
        if (start === null) return;
        const dx = e.changedTouches[0]!.clientX - start;
        if (Math.abs(dx) > 40) go(i + (dx < 0 ? 1 : -1));
      }}
    >
      <div className="relative aspect-[4/5] w-full sm:aspect-[16/10] lg:aspect-[21/9] lg:max-h-[78vh]">
        {slides.map((s, k) => {
          const active = k === i;
          const inner = (
            <>
              <img
                src={s.image.large}
                srcSet={`${s.image.small} 400w, ${s.image.medium} 800w, ${s.image.large} 1600w`}
                sizes="100vw"
                alt=""
                loading={k === 0 ? 'eager' : 'lazy'}
                fetchPriority={k === 0 ? 'high' : 'auto'}
                decoding="async"
                className="absolute inset-0 size-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent sm:bg-gradient-to-r sm:from-black/60 sm:via-black/20" />
              <div ref={(el) => void (textRefs.current[k] = el)} className={cx('absolute inset-x-0 bottom-0 flex max-w-2xl flex-col items-start gap-3 p-6 pb-14 text-white sm:inset-y-0 sm:justify-center sm:p-12 lg:p-20', k === 0 && 'slide-in-children')}>
                {s.countdown_to && <Countdown to={s.countdown_to} />}
                <h2 className="font-display text-4xl leading-[1.05] font-medium tracking-tight sm:text-5xl lg:text-6xl">{s.title}</h2>
                {s.text && <p className="max-w-md text-[15px] text-white/90 sm:text-lg">{s.text}</p>}
                {s.button_text && <span className="mt-2 inline-flex h-12 items-center bg-cream px-7 text-[13px] font-medium tracking-widest text-ink uppercase">{s.button_text}</span>}
              </div>
            </>
          );
          return (
            <div key={s.id} className={cx('absolute inset-0 transition-opacity duration-700', active ? 'z-10 opacity-100' : 'pointer-events-none opacity-0')} role="group" aria-roledescription="slide" aria-label={`${k + 1} of ${n}`} aria-hidden={!active}>
              {s.link_url ? (
                <Link to={s.link_url} tabIndex={active ? 0 : -1} className="block size-full">
                  {inner}
                </Link>
              ) : (
                inner
              )}
            </div>
          );
        })}
      </div>
      {n > 1 && (
        <>
          <button type="button" onClick={() => go(i - 1)} className="absolute top-1/2 left-3 z-20 hidden size-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-ink shadow transition hover:bg-white sm:flex" aria-label="Previous slide">
            <Icon name="chevron-left" />
          </button>
          <button type="button" onClick={() => go(i + 1)} className="absolute top-1/2 right-3 z-20 hidden size-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-ink shadow transition hover:bg-white sm:flex" aria-label="Next slide">
            <Icon name="chevron-right" />
          </button>
          <div className="absolute inset-x-0 bottom-4 z-20 flex justify-center gap-1">
            {slides.map((s, k) => (
              <button key={s.id} type="button" onClick={() => go(k)} className="flex h-8 w-8 items-center justify-center" aria-label={`Show slide ${k + 1}`} aria-current={k === i}>
                <span className={cx('h-1 rounded-full bg-white transition-all', k === i ? 'w-6' : 'w-2 opacity-60')} />
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
