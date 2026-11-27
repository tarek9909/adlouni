import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { createBrowserRouter, matchRoutes } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { routes } from './app/router.tsx';
import { ApiError } from './data/api.ts';
import type { SeedData } from './ssr/plan.ts';
import './styles.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 15 * 60_000,
      refetchOnWindowFocus: false,
      retry: (n, e) => (e instanceof ApiError ? (e.status === 0 || e.status >= 500) && n < 2 : n < 1),
    },
  },
});

async function start() {
  const root = document.getElementById('root')!;
  // the server drew this page (see entry-server.tsx) and left the data it used here
  const seeds = document.getElementById('__seed');
  if (seeds?.textContent) {
    try {
      for (const s of JSON.parse(seeds.textContent) as SeedData) queryClient.setQueryData(s.key, s.data);
    } catch {
      /* unreadable: the app fetches its data as usual */
    }
  }
  const drawn = root.hasChildNodes();
  if (drawn) {
    // let the browser show the server's page first: when the code is already here (fast
    // connections), taking over before that first paint would only hold the page back
    await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    // the page's code must be loaded before taking the page over, or the first draw would be empty
    await Promise.all(
      (matchRoutes(routes, window.location) ?? [])
        .filter((m) => m.route.lazy)
        .map(async (m) => {
          const loaded = await (m.route.lazy as () => Promise<object>)();
          Object.assign(m.route, loaded, { lazy: undefined });
        }),
    );
  }
  const app = (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={createBrowserRouter(routes)} />
      </QueryClientProvider>
    </StrictMode>
  );
  // a mismatch (say, a countdown that moved on) just redraws in the browser: nothing breaks;
  // counted so tests/ssr-check.mjs can tell when the server and the app disagree
  if (drawn)
    hydrateRoot(root, app, {
      onRecoverableError: (e) => {
        window.__hydrationErrors = (window.__hydrationErrors ?? 0) + 1;
        if (import.meta.env.DEV) console.warn('server and browser drew different pages', e);
      },
    });
  else createRoot(root).render(app);
}

void start();

declare global {
  interface Window {
    __hydrationErrors?: number;
  }
}
