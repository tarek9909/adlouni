/**
 * Draws a store page on the server (built with `vite build --ssr`, loaded by the API's
 * modules/seo.ts). The page arrives as finished HTML, so a phone shows the main photo and text
 * before the app's code has downloaded; the app then takes the page over (main.tsx).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { routes } from './app/router.tsx';
import type { SeedData } from './ssr/plan.ts';

export { cached, planFor } from './ssr/plan.ts';

const handler = createStaticHandler(routes);

/** The page's HTML for inside <div id="root">, or null when it should be drawn in the browser instead. */
export async function render(url: string, seeds: SeedData): Promise<string | null> {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false, enabled: false } } });
  for (const s of seeds) qc.setQueryData(s.key, s.data);
  const context = await handler.query(new Request(new URL(url, 'http://store.local')));
  if (context instanceof Response) return null; // a redirect: let the browser follow it
  const router = createStaticRouter(handler.dataRoutes, context);
  try {
    // hydrate={false}: no inline script (the store's security policy allows none); the browser
    // router needs no data from here because the store's routes have no loaders
    return renderToString(
      <QueryClientProvider client={qc}>
        <StaticRouterProvider router={router} context={context} hydrate={false} />
      </QueryClientProvider>,
    );
  } finally {
    qc.clear();
  }
}
