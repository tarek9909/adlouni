import { lazy, Suspense, useEffect, useRef } from 'react';
import { Outlet, ScrollRestoration, useLocation } from 'react-router';
import { startMotion } from '../motion/motion.ts';
import { markFirstPageShown } from '../ui/first-page.ts';
import { Footer } from './Footer.tsx';
import { Band, Header } from './Header.tsx';
import { panels, usePanel } from './ui-state.ts';

// drawers download on first open, not on first load
const CartDrawer = lazy(() => import('../features/cart/CartDrawer.tsx'));
const MenuDrawer = lazy(() => import('./MenuDrawer.tsx'));
const SearchLayer = lazy(() => import('./SearchLayer.tsx'));

/** Which page this is, for styles that depend on it (the clear header over the home banner). */
function pageOf(path: string): string {
  if (path === '/') return 'home';
  if (path.startsWith('/products/')) return 'product';
  if (path.startsWith('/c/') || path === '/sale') return 'list';
  return path.split('/')[1] || 'home';
}

export function Layout() {
  const panel = usePanel();
  const loc = useLocation();
  const main = useRef<HTMLElement>(null);
  const shownPath = useRef(loc.pathname);
  useEffect(() => panels.set(null), [loc.pathname]);
  useEffect(markFirstPageShown, []);
  useEffect(startMotion, []);
  // a new page fades up (not the first one: the server already drew it). The class comes off when
  // the fade ends: a transform left on <main> would pin the fixed phone bars to it, not the screen.
  useEffect(() => {
    if (shownPath.current === loc.pathname) return;
    shownPath.current = loc.pathname;
    const m = main.current;
    if (!m) return;
    m.classList.remove('enter');
    void m.offsetWidth;
    m.classList.add('enter');
    // the page's own animations bubble up here too: only main's fade counts
    const done = (e: AnimationEvent) => {
      if (e.target !== m) return;
      m.classList.remove('enter');
      m.removeEventListener('animationend', done);
    };
    m.addEventListener('animationend', done);
    return () => m.removeEventListener('animationend', done);
  }, [loc.pathname]);
  return (
    <div data-page={pageOf(loc.pathname)}>
      <a href="#main" className="skip">
        Skip to content
      </a>
      <Band />
      <Header />
      <main id="main" ref={main} tabIndex={-1}>
        <Outlet />
      </main>
      <Footer />
      <ScrollRestoration getKey={(l) => l.pathname + l.search} />
      <Suspense fallback={null}>
        {(panel === 'cart' || (typeof window !== 'undefined' && window.__cartLoaded)) && <CartDrawer open={panel === 'cart'} onClose={() => panels.set(null)} />}
        {(panel === 'menu' || (typeof window !== 'undefined' && window.__menuLoaded)) && <MenuDrawer open={panel === 'menu'} onClose={() => panels.set(null)} />}
        {(panel === 'search' || (typeof window !== 'undefined' && window.__searchLoaded)) && <SearchLayer open={panel === 'search'} onClose={() => panels.set(null)} />}
      </Suspense>
    </div>
  );
}

declare global {
  interface Window {
    __cartLoaded?: boolean;
    __menuLoaded?: boolean;
    __searchLoaded?: boolean;
  }
}
