import { lazy, Suspense, useEffect } from 'react';
import { Outlet, ScrollRestoration, useLocation } from 'react-router';
import { Footer } from './Footer.tsx';
import { markFirstPageShown } from '../ui/ProductCard.tsx';
import { Header } from './Header.tsx';
import { panels, usePanel } from './ui-state.ts';

// drawers (and the animation library inside them) download on first open, not on first load
const CartDrawer = lazy(() => import('../features/cart/CartDrawer.tsx'));
const MenuDrawer = lazy(() => import('./MenuDrawer.tsx'));

export function Layout() {
  const panel = usePanel();
  const loc = useLocation();
  useEffect(() => panels.set(null), [loc.pathname]);
  useEffect(markFirstPageShown, []);
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-ink focus:px-4 focus:py-2 focus:text-white">
        Skip to content
      </a>
      <Header />
      <main id="main" className="flex-1">
        <Outlet />
      </main>
      <Footer />
      <ScrollRestoration getKey={(l) => l.pathname + l.search} />
      <Suspense fallback={null}>
        {(panel === 'cart' || (typeof window !== 'undefined' && window.__cartLoaded)) && <CartDrawer open={panel === 'cart'} onClose={() => panels.set(null)} />}
        {(panel === 'menu' || (typeof window !== 'undefined' && window.__menuLoaded)) && <MenuDrawer open={panel === 'menu'} onClose={() => panels.set(null)} />}
      </Suspense>
    </div>
  );
}

declare global {
  interface Window {
    __cartLoaded?: boolean;
    __menuLoaded?: boolean;
  }
}
