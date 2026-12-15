// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../data/api.ts';
import type { StoreConfig, Tracking } from '../../data/types.ts';

const get = vi.hoisted(() => vi.fn());
vi.mock('../../data/api.ts', async (orig) => {
  const m = await orig<typeof import('../../data/api.ts')>();
  return { ...m, api: { ...m.api, get } };
});

import OrderPage from './OrderPage.tsx';

const config = { store: { name: 'Adlouni', whatsappNumber: '+961 70 123 456', currency: 'USD', contactEmail: '' }, topBarText: '', freeDeliveryThresholdCents: null, categories: [], saleOn: false, deliveryAreas: [], sizes: [], colours: [] } as unknown as StoreConfig;
const order: Tracking = {
  number: 'ADL-1001',
  status: 'new',
  placed_at: '2026-12-15T10:00:00Z',
  firstName: 'Maya',
  area: 'Downtown',
  subtotal_cents: 4000,
  promo_savings_cents: 0,
  order_offer_cents: 0,
  code_discount_cents: 0,
  delivery_fee_cents: 400,
  total_cents: 4400,
  items: [{ title: 'Linen Tee', colour: 'Black', size: 'M', qty: 1, unit_price_cents: 4000, line_total_cents: 4000, image: '/img/tee-400.jpg' }],
  history: [{ status: 'new', at: '2026-12-15T10:00:00Z' }],
};

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
});
afterEach(() => cleanup());

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
function setup(url: string, seed?: Tracking) {
  const qc = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  qc.setQueryData(['config'], config);
  if (seed) qc.setQueryData(['track', 'a'.repeat(24)], seed);
  const router = createMemoryRouter(
    [
      {
        path: '/order/:token',
        element: (
          <>
            <OrderPage />
            <Where />
          </>
        ),
      },
    ],
    { initialEntries: [url] },
  );
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { qc };
}
const TOKEN = 'a'.repeat(24);

describe('P2.1 a failed refresh', () => {
  it('keeps the order on screen and says it could not refresh', async () => {
    get.mockImplementation((path: string) => (path.startsWith('/orders/track') ? Promise.reject(new ApiError(0, 'network', 'No connection.')) : Promise.resolve(config)));
    const { qc } = setup(`/order/${TOKEN}`, order);
    await qc.refetchQueries({ queryKey: ['track', TOKEN] });
    await waitFor(() => expect(screen.getByText(/Couldn’t refresh, retrying/)).toBeTruthy());
    expect(screen.queryByText(/Something went/)).toBeNull();
    expect(screen.getByText('Linen Tee')).toBeTruthy();
    expect(screen.getByText(/Order ADL-1001/)).toBeTruthy();
  });
  it('with nothing to show, a server error is the error page with Try again', async () => {
    get.mockImplementation((path: string) => (path.startsWith('/orders/track') ? Promise.reject(new ApiError(500, 'server', 'Server error.')) : Promise.resolve(config)));
    setup(`/order/${TOKEN}`);
    expect(await screen.findByText(/Something went/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('P2.10 a link that does not lead to an order', () => {
  it('says "We can’t find this order" with a working WhatsApp button', async () => {
    get.mockImplementation((path: string) => (path.startsWith('/orders/track') ? Promise.reject(new ApiError(404, 'not_found', 'Order not found.')) : Promise.resolve(config)));
    setup(`/order/${TOKEN}`);
    expect(await screen.findByText(/find/)).toBeTruthy();
    const wa = (await screen.findByRole('link', { name: /WhatsApp/ })) as HTMLAnchorElement;
    expect(wa.href).toContain('https://wa.me/96170123456');
  });
  it('"Thank you" shows once, then ?placed=1 leaves the address', async () => {
    get.mockImplementation((path: string) => Promise.resolve(path.startsWith('/orders/track') ? order : config));
    setup(`/order/${TOKEN}?placed=1`, order);
    expect(await screen.findByText(/Thank you,/)).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/order/${TOKEN}`));
    // still the same visit: the greeting stays until the page is left
    expect(screen.getByText(/Thank you,/)).toBeTruthy();
  });
  it('a revisit without ?placed says "Your order"', async () => {
    get.mockImplementation((path: string) => Promise.resolve(path.startsWith('/orders/track') ? order : config));
    setup(`/order/${TOKEN}`, order);
    expect(await screen.findByText(/Your order,/)).toBeTruthy();
    expect(screen.queryByText(/Thank you,/)).toBeNull();
  });
});

describe('P2.16 photos in "What you ordered"', () => {
  it('shows the line photo when the server sends one', async () => {
    get.mockImplementation((path: string) => Promise.resolve(path.startsWith('/orders/track') ? order : config));
    setup(`/order/${TOKEN}`, order);
    await screen.findByText('Linen Tee');
    expect(document.querySelector('.sl img')?.getAttribute('src')).toBe('/img/tee-400.jpg');
  });
});
