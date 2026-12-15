import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import type { Me } from './auth/session.ts';
import { makeClient, OWNER_ME } from './test-utils.tsx';

/**
 * Like renderApp in test-utils, but inside a data router (pages that block navigation with
 * useBlocker need one), and with a fetch stand-in: `routes` maps "METHOD /path" (admin API paths,
 * query string left out) to a reply, or to a function that makes one.
 */
type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };
export type Routes = Record<string, Reply | ((req: { url: string; init: RequestInit | undefined }) => Reply | Promise<Reply>)>;

export function mockApi(routes: Routes) {
  const calls: { key: string; init: RequestInit | undefined }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace(/^.*\/api\/v1\/admin/, '').split('?')[0]!;
    const key = `${init?.method ?? 'GET'} ${path}`;
    calls.push({ key, init });
    const h = routes[key];
    if (!h) return new Response(JSON.stringify({ error: { code: 'not_found', message: `no mock for ${key}` } }), { status: 404 });
    const r = typeof h === 'function' ? await h({ url: String(input), init }) : h;
    const status = r.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(r.body ?? {}), { status, headers: { 'Content-Type': 'application/json', ...r.headers } });
  });
  vi.stubGlobal('fetch', fn);
  return { calls, count: (key: string) => calls.filter((c) => c.key === key).length };
}

export function renderRoute(ui: ReactElement, opts: { path?: string; route?: string; me?: Me | null; client?: QueryClient } = {}) {
  const client = opts.client ?? makeClient(opts.me === undefined ? OWNER_ME : opts.me);
  const router = createMemoryRouter([{ path: opts.path ?? '*', element: ui }], { initialEntries: [opts.route ?? '/'] });
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, client, router };
}
