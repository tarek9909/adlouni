import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { Toaster } from 'sonner';
import { router } from './app/router.tsx';
import { meKey } from './auth/session.ts';
import { ApiError, setUnauthorizedHandler } from './data/api.ts';
import './styles.css';

/**
 * Cache defaults (plan section 8): data stays fresh for 60 s unless a query says
 * otherwise, no refetch storm on focus for long-lived catalogue data, and no retries
 * for client errors. 503 "busy" is retried with backoff.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: false,
      retry: (n, e) => (e instanceof ApiError ? (e.status === 503 || e.status === 0) && n < 3 : n < 1),
      retryDelay: (n) => Math.min(1000 * 2 ** n, 8000),
    },
    mutations: { retry: false },
  },
});

setUnauthorizedHandler(() => {
  const was = queryClient.getQueryData(meKey);
  if (was) {
    queryClient.clear();
    queryClient.setQueryData(meKey, null);
  }
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      {/* top-right, under the header: never covers the sticky save bars at the bottom */}
      <Toaster position="top-right" offset={{ top: 64 }} mobileOffset={{ top: 64 }} closeButton toastOptions={{ className: 'font-sans text-sm', duration: 4000 }} />
    </QueryClientProvider>
  </StrictMode>,
);
