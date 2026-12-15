import { isRouteErrorResponse, Navigate, useRouteError, type RouteObject } from 'react-router';
import { ButtonLink } from '../ui/kit.tsx';
import { Layout } from './Layout.tsx';

const lazy = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({ Component: (await load()).default });

function RouteError() {
  const e = useRouteError();
  const chunk = e instanceof Error && /dynamically imported module|Importing a module script failed|Failed to fetch/.test(e.message);
  return (
    <div className="wrap empty empty-page">
      <p className="eyebrow">{isRouteErrorResponse(e) && e.status === 404 ? 'Page not found' : 'Adlouni Stores'}</p>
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

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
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
    ],
  },
];

