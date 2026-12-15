import { createBrowserRouter, Navigate, Outlet, useLocation, type RouteObject } from 'react-router';
import { can, useMe, type Need } from '../auth/session.ts';
import { ErrorState, PageSkeleton } from '../ui/layout.tsx';
import { AppLayout } from './layout.tsx';
import { Forbidden, NotFound, RouteError } from './pages.tsx';

/** Shows the 403 page instead of the screen when the person lacks the area (plan section 7). */
function Guard({ need }: { need: Need }) {
  const { data: me } = useMe();
  if (!can(me, need, 'view')) return <Forbidden />;
  return <Outlet />;
}

function RequireAuth() {
  const { data: me, isLoading, error, refetch } = useMe();
  const loc = useLocation();
  if (isLoading) return <div className="p-8"><PageSkeleton /></div>;
  if (error) return <div className="p-8"><ErrorState error={error} onRetry={() => refetch()} /></div>;
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <AppLayout />;
}

const lazy = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({ Component: (await load()).default });

const guarded = (need: Need, children: RouteObject[]): RouteObject => ({ element: <Guard need={need} />, children });

export const routes: RouteObject[] = [
  // the sign-in pages get the same "new version, reload" screen as the rest of the dashboard
  { path: '/login', lazy: lazy(() => import('../features/auth/LoginPage.tsx')), errorElement: <RouteError /> },
  { path: '/reset', lazy: lazy(() => import('../features/auth/ForgotPage.tsx')), errorElement: <RouteError /> },
  { path: '/reset/:token', lazy: lazy(() => import('../features/auth/ResetPage.tsx')), errorElement: <RouteError /> },
  {
    element: <RequireAuth />,
    errorElement: <RouteError />,
    children: [
      { index: true, lazy: lazy(() => import('../features/overview/OverviewPage.tsx')) },
      guarded('orders', [
        { path: '/orders', lazy: lazy(() => import('../features/orders/OrdersPage.tsx')) },
        { path: '/orders/print', lazy: lazy(() => import('../features/orders/SlipsPage.tsx')) },
        { path: '/orders/:id', lazy: lazy(() => import('../features/orders/OrderPage.tsx')) },
      ]),
      guarded('customers', [
        { path: '/customers', lazy: lazy(() => import('../features/customers/CustomersPage.tsx')) },
        { path: '/customers/:id', lazy: lazy(() => import('../features/customers/CustomerPage.tsx')) },
      ]),
      guarded('products', [
        { path: '/products', lazy: lazy(() => import('../features/products/ProductsPage.tsx')) },
        { path: '/products/new', lazy: lazy(() => import('../features/products/NewProductPage.tsx')) },
        { path: '/stock', lazy: lazy(() => import('../features/products/StockPage.tsx')) },
        { path: '/products/:id', lazy: lazy(() => import('../features/products/ProductPage.tsx')) },
      ]),
      guarded('catalog', [
        { path: '/categories', lazy: lazy(() => import('../features/catalog/CategoriesPage.tsx')) },
        { path: '/sizes', lazy: lazy(() => import('../features/catalog/SizesPage.tsx')) },
      ]),
      guarded('promotions', [
        { path: '/promotions', lazy: lazy(() => import('../features/promotions/PromotionsPage.tsx')) },
        { path: '/promotions/new', lazy: lazy(() => import('../features/promotions/PromotionPage.tsx')) },
        { path: '/promotions/:id', lazy: lazy(() => import('../features/promotions/PromotionPage.tsx')) },
      ]),
      guarded('codes_loyalty', [
        { path: '/codes', lazy: lazy(() => import('../features/codes/CodesPage.tsx')) },
        { path: '/loyalty', lazy: lazy(() => import('../features/loyalty/LoyaltyPage.tsx')) },
      ]),
      guarded('content', [
        { path: '/home-page', lazy: lazy(() => import('../features/content/HomePage.tsx')) },
        { path: '/pages', lazy: lazy(() => import('../features/content/InfoPagesPage.tsx')) },
      ]),
      guarded('delivery', [{ path: '/delivery', lazy: lazy(() => import('../features/delivery/DeliveryPage.tsx')) }]),
      guarded('reports', [
        { path: '/reports', lazy: lazy(() => import('../features/reports/ReportsPage.tsx')) },
        { path: '/reports/:name', lazy: lazy(() => import('../features/reports/ReportsPage.tsx')) },
      ]),
      guarded('owner', [
        { path: '/settings', lazy: lazy(() => import('../features/settings/SettingsPage.tsx')) },
        { path: '/staff', lazy: lazy(() => import('../features/staff/StaffPage.tsx')) },
        { path: '/activity', lazy: lazy(() => import('../features/activity/ActivityPage.tsx')) },
      ]),
      { path: '*', element: <NotFound /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
