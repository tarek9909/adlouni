import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { cartCount, useCart } from '../data/cart.ts';
import { useConfig } from '../data/queries.ts';
import { cx } from '../lib/format.ts';
import { DEFAULT_STORE_NAME } from '../lib/seo.ts';
import { Icon, Lockup } from '../ui/kit.tsx';
import { MarqueePause, useMarqueePause } from '../ui/MarqueePause.tsx';
import { panels, usePanel } from './ui-state.ts';

// the Shop menu's code loads at the first sign of interest (pointer, focus or tap), not with the page
const loadMega = () => import('./Mega.tsx');
const Mega = lazy(loadMega);

/** The running announcement band: the store's top-bar text, then the messages set in the dashboard. */
export function Band() {
  const cfg = useConfig();
  const [paused, togglePause] = useMarqueePause();
  const band = cfg.data?.band;
  const notes = [...(band ? band.messages : [cfg.data?.topBarText]), ...(cfg.data?.saleOn && (band?.saleNote ?? true) ? ['Sale & deals on now'] : [])].filter((t): t is string => !!t);
  if (cfg.data && !notes.length) return null;
  const row = notes.map((t, i) => (
    <span key={i} style={{ display: 'contents' }}>
      <span>{t}</span>
      <i />
    </span>
  ));
  return (
    <div className={cx('band mq', paused && 'is-paused')} role="note" aria-label={notes.join('. ')}>
      <div className="mq-track" aria-hidden>
        {row}
      </div>
      <div className="mq-track" aria-hidden>
        {row}
      </div>
      <MarqueePause paused={paused} onToggle={togglePause} label="the announcements" />
    </div>
  );
}

/** The menu panel before its code has loaded (and on the server): an empty, closed box, so the Shop button's aria-controls always points at something. */
function MegaShell() {
  return <div className="mega" id="mega" aria-label="Shop by category" inert />;
}

export function Header() {
  const cfg = useConfig();
  const lines = useCart();
  const count = cartCount(lines);
  const loc = useLocation();
  const panel = usePanel();
  const [mega, setMega] = useState(false);
  const [megaWanted, setMegaWanted] = useState(false);
  const want = () => {
    if (megaWanted) return;
    void loadMega();
    setMegaWanted(true);
  };
  const [scrolled, setScrolled] = useState(false);
  const [away, setAway] = useState(false);
  const [bump, setBump] = useState(0);
  const prev = useRef(count);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hdr = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  // the count jumps when a piece is added
  useEffect(() => {
    if (count > prev.current) setBump((n) => n + 1);
    prev.current = count;
  }, [count]);
  // a new page closes the menu, and cancels a hover that was about to open it again: moving onto
  // the menu and clicking a category within 90 ms used to reopen it over the new page
  useEffect(() => {
    clearTimeout(timer.current);
    setMega(false);
  }, [loc.pathname, loc.search]);
  useEffect(() => () => clearTimeout(timer.current), []);

  // clear over the home banner until scrolled; slips away while scrolling down, back on the way up
  useEffect(() => {
    let y = window.scrollY;
    let raf = 0;
    const on = () => {
      raf = 0;
      const now = window.scrollY;
      setScrolled(now > 24);
      if (Math.abs(now - y) > 6) setAway(now > y && now > 520);
      y = now;
    };
    on();
    const f = () => (raf ||= requestAnimationFrame(on));
    addEventListener('scroll', f, { passive: true });
    return () => {
      removeEventListener('scroll', f);
      cancelAnimationFrame(raf);
    };
  }, []);
  const hidden = away && !mega && !panel;
  useEffect(() => {
    document.body.classList.toggle('hdr-away', hidden);
  }, [hidden]);
  useEffect(() => setAway(false), [loc.pathname]);

  // Escape and a tap elsewhere close the menu
  useEffect(() => {
    if (!mega) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // focus inside the closing panel would be lost (the panel turns inert): back to the Shop button
      const panelEl = document.getElementById('mega');
      if (panelEl && panelEl.contains(document.activeElement)) trigger.current?.focus();
      setMega(false);
    };
    const down = (e: PointerEvent) => !hdr.current?.contains(e.target as Node) && setMega(false);
    addEventListener('keydown', key);
    addEventListener('pointerdown', down);
    return () => {
      removeEventListener('keydown', key);
      removeEventListener('pointerdown', down);
    };
  }, [mega]);

  const later = (open: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMega(open), open ? 90 : 220);
  };
  const hover = (fn: () => void) => (e: React.PointerEvent) => e.pointerType === 'mouse' && fn();
  const name = cfg.data?.store.name ?? DEFAULT_STORE_NAME;
  const shopOn = loc.pathname.startsWith('/c/') || loc.pathname.startsWith('/products/');

  return (
    <header ref={hdr} className={cx('hdr', scrolled && 'is-scrolled', hidden && 'is-away', mega && 'mega-open')} id="hdr">
      <div className="hdr-in wrap">
        {/* the menu panel follows the nav in the page order (so Tab goes from Shop into it); the menu closes when focus leaves this group */}
        <div className="hdr-left" onBlur={(e) => mega && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node) && setMega(false)}>
          <button type="button" className="icon-btn hdr-menu" onClick={() => panels.set('menu')} aria-label="Open menu">
            <Icon name="menu" />
          </button>
          <nav className="hdr-nav" aria-label="Main" onPointerLeave={hover(() => later(false))}>
            <NavLink className="nav-l ul" to="/" end>
              Home
            </NavLink>
            <button
              ref={trigger}
              type="button"
              className="nav-l"
              data-mega=""
              aria-expanded={mega}
              aria-controls="mega"
              aria-current={shopOn ? 'page' : undefined}
              onClick={() => {
                want();
                clearTimeout(timer.current);
                setMega((v) => !v);
              }}
              onFocus={want}
              onPointerEnter={hover(() => {
                want();
                later(true);
              })}
            >
              <span className="ul">Shop</span>
              <Icon name="chev-d" />
            </button>
            <NavLink className="nav-l ul" to="/sale">
              Sale &amp; deals
            </NavLink>
            <NavLink className="nav-l ul" to="/about">
              About us
            </NavLink>
          </nav>
          {megaWanted ? (
            <Suspense fallback={<MegaShell />}>
              <Mega cats={cfg.data?.categories ?? []} open={mega} onPointerEnter={hover(() => later(true))} onPointerLeave={hover(() => later(false))} />
            </Suspense>
          ) : (
            <MegaShell />
          )}
        </div>
        <Link className="hdr-lock" to="/">
          <span className="sr">Home: </span>
          <Lockup name={name} />
        </Link>
        <div className="hdr-act">
          <button type="button" className="icon-btn" onClick={() => panels.set('search')} aria-label="Search">
            <Icon name="search" />
          </button>
          <button type="button" className="icon-btn bag" onClick={() => panels.set('cart')} aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`}>
            <Icon name="cart" />
            <span key={bump} className={cx('bag-n', bump > 0 && 'bump')} hidden={!count}>
              {count > 99 ? '99+' : count}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
