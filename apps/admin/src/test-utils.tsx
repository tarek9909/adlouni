import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import { meKey, type Me } from './auth/session.ts';

/** jsdom has no matchMedia: answer every query with the same value (true = wide screen). */
export function mockMedia(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (q: string) => ({ matches, media: q, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn() }),
  });
}

export const OWNER_ME: Me = {
  id: 1,
  name: 'Owner One',
  email: 'owner@x.test',
  role: 'owner',
  permissions: {},
  flags: { assistant: false, email: true },
  store: { name: 'Adlouni', timeZone: 'Asia/Beirut', lowStockThreshold: 3, defaultCountryCode: '961' },
};

export function makeClient(me: Me | null = OWNER_ME) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(meKey, me);
  return qc;
}

/** Renders inside a query client (signed in as the owner unless told otherwise) and a data router (pages use blockers and loaders-era hooks). */
export function renderApp(ui: ReactElement, opts: { route?: string; me?: Me | null; client?: QueryClient } = {}) {
  const client = opts.client ?? makeClient(opts.me === undefined ? OWNER_ME : opts.me);
  const router = createMemoryRouter([{ path: '*', element: ui }], { initialEntries: [opts.route ?? '/'] });
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...view, client, router };
}
