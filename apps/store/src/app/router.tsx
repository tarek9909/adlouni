import { isRouteErrorResponse, Navigate, useRouteError, type RouteObject } from 'react-router';
import { ButtonLink, Container } from '../ui/kit.tsx';
import { Layout } from './Layout.tsx';

const lazy = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({ Component: (await load()).default });

function RouteError() {
  const e = useRouteError();
  const chunk = e instanceof Error && /dynamically imported module|Importing a module script failed|Failed to fetch/.test(e.message);
  return (
    <Container className="py-24 text-center">
      <p className="font-display text-3xl">{isRouteErrorResponse(e) && e.status === 404 ? 'Page not found' : chunk ? 'The store was just updated' : 'Something went wrong'}</p>
      <p className="mt-3 text-ink-2">{chunk ? 'Reload to continue shopping.' : 'Please reload the page.'}</p>
      <button type="button" className="mt-8 h-12 bg-ink px-8 text-sm font-medium tracking-wide text-cream uppercase" onClick={() => window.location.reload()}>
        Reload
      </button>
      <div className="mt-4">
        <ButtonLink to="/" variant="ghost" size="sm">
          Home
        </ButtonLink>
      </div>
    </Container>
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
      { path: '/pages/:slug', lazy: lazy(() => import('../features/pages/InfoPage.tsx')) },
      { path: '*', lazy: lazy(() => import('../features/pages/NotFound.tsx')) },
    ],
  },
];

