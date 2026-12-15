import { isRouteErrorResponse, Navigate, useRouteError, type RouteObject } from 'react-router';
import { DEFAULT_STORE_NAME } from '../lib/seo.ts';
import { ButtonLink } from '../ui/kit.tsx';
import { Layout } from './Layout.tsx';

const lazy = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({ Component: (await load()).default });

function RouteError() {
  const e = useRouteError();
  const chunk = e instanceof Error && /dynamically imported module|Importing a module script failed|Failed to fetch/.test(e.message);
  return (
    <div className="wrap empty empty-page">
      <p className="eyebrow">{isRouteErrorResponse(e) && e.status === 404 ? 'Page not found' : DEFAULT_STORE_NAME}</p>
      <p className="d2">{isRouteErrorResponse(e) && e.status === 404 ? 'Page not found' : chunk ? 'The store was just updated' : 'Something went wrong'}</p>
      <p className="muted">{chunk ? 'Reload to continue shopping.' : 'Please reload the page.'}</p>
      <button type="button" className="btn" onClick={() => window.location.reload()}>
        Reload
      </button>
      <ButtonLink to="/" variant="outline" size="sm">
        Home
      </ButtonLink>
    </div>
  );
}

/**
 * The pages inside the store's shell. The error screen is on a pathless route around the pages, not
 * on the shell itself: a page that throws (or whose code fails to load) shows the error between the
 * header and the footer instead of replacing them, so the shopper can still search, open the cart and leave.
 */
export const shellRoutes = (pages: RouteObject[]): RouteObject[] => [
  {
    element: <Layout />,
    // the shell's own failure (rare): the error alone
    errorElement: <RouteError />,
    children: [{ errorElement: <RouteError />, children: pages }],
  },
];

export const routes: RouteObject[] = shellRoutes([
  { index: true, lazy: lazy(() => import('../features/home/HomePage.tsx')) },
  // the all-products page was removed (products are browsed by category); old links land on the home page
  { path: '/shop', element: <Navigate to="/" replace /> },
  { path: '/sale', lazy: lazy(() => import('../features/list/ListPage.tsx')) },
  { path: '/c/:slug', lazy: lazy(() => import('../features/list/ListPage.tsx')) },
  { path: '/products/:slug', lazy: lazy(() => import('../features/product/ProductPage.tsx')) },
  { path: '/search', lazy: lazy(() => import('../features/search/SearchPage.tsx')) },
  { path: '/checkout', lazy: lazy(() => import('../features/checkout/CheckoutPage.tsx')) },
  { path: '/order/:token', lazy: lazy(() => import('../features/order/OrderPage.tsx')) },
  { path: '/about', lazy: lazy(() => import('../features/pages/AboutPage.tsx')) },
  { path: '/pages/about-us', element: <Navigate to="/about" replace /> },
  { path: '/pages/:slug', lazy: lazy(() => import('../features/pages/InfoPage.tsx')) },
  { path: '*', lazy: lazy(() => import('../features/pages/NotFound.tsx')) },
]);
