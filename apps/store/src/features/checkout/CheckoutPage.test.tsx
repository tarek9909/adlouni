// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../data/api.ts';
import { cart } from '../../data/cart.ts';
import { promoCode } from '../../data/code.ts';
import type { Quote, StoreConfig } from '../../data/types.ts';

const post = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
vi.mock('../../data/api.ts', async (orig) => {
  const m = await orig<typeof import('../../data/api.ts')>();
  return { ...m, api: { ...m.api, post, get } };
});

import CheckoutPage from './CheckoutPage.tsx';

const config = {
  store: { name: 'Adlouni', whatsappNumber: '+961 70 123 456', currency: 'USD', contactEmail: '' },
  topBarText: '',
  freeDeliveryThresholdCents: 6000,
  categories: [],
  saleOn: false,
  deliveryAreas: [{ id: 1, name: 'Downtown', fee_cents: 400 }],
  sizes: [],
  colours: [],
  pages: [{ slug: 'terms', title: 'Terms' }],
} as unknown as StoreConfig;

const quote = (o: Partial<Quote> = {}): Quote => ({
  lines: [{ productId: 1, colourId: 2, sizeId: 3, title: 'Tee', colour: 'Black', size: 'M', qty: 1, unitPriceCents: 4000, originalUnitPriceCents: 4000, lineTotalCents: 4000, available: 5 }],
  subtotalCents: 4000,
  promoSavingsCents: 0,
  orderOfferCents: 0,
  code: { status: 'none' },
  deliveryFeeCents: 400,
  freeDeliveryRemainingCents: 2000,
  totalCents: 4400,
  deliveryAreaChosen: true,
  problems: [],
  ...o,
});

const saved = { name: 'Maya Khoury', phone: '70 123 456', email: '', areaId: '1', street: 'Riad El Solh', building: 'Nour', floor: '3', referencePoint: 'Near the bakery' };

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});

let quoteAnswer: () => Promise<Quote>;
beforeEach(() => {
  localStorage.setItem('adl:details', JSON.stringify(saved));
  cart.clear();
  cart.add({ productId: 1, colourId: 2, sizeId: 3, qty: 1, title: 'Tee', slug: 'tee', colour: 'Black', size: 'M', image: null });
  promoCode.set('');
  post.mockReset();
  get.mockReset().mockResolvedValue(config);
  quoteAnswer = () => Promise.resolve(quote());
  post.mockImplementation((path: string) => (path === '/cart/quote' ? quoteAnswer() : Promise.reject(new Error(`unexpected POST ${path}`))));
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

function setup(orderRoute: { loader?: () => Promise<null> } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['config'], config);
  const router = createMemoryRouter(
    [
      { path: '/checkout', element: <CheckoutPage /> },
      { path: '/order/:token', element: <p>ORDER PAGE</p>, ...orderRoute },
    ],
    { initialEntries: ['/checkout'] },
  );
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router };
}

const placeButtons = () => screen.getAllByRole('button').filter((b) => /Place order|Updating total|Fix the items/.test(b.textContent ?? ''));
const submit = () => fireEvent.click(placeButtons()[0]!);
/** the button is enabled once the quote has answered */
const ready = () => waitFor(() => expect(placeButtons()[0]!.hasAttribute('disabled')).toBe(false));

describe('P2.3 the order button waits for the total', () => {
  it('says "Updating total…" and is disabled until the quote is back', async () => {
    let release!: (q: Quote) => void;
    quoteAnswer = () => new Promise<Quote>((r) => (release = r));
    setup();
    expect(placeButtons()[0]!.textContent).toContain('Updating total');
    expect(placeButtons()[0]!.hasAttribute('disabled')).toBe(true);
    await act(async () => release(quote()));
    await ready();
    expect(placeButtons()[0]!.textContent).toContain('Place order · $44');
  });

  it('changing the region locks the button until the new total arrives', async () => {
    setup();
    await ready();
    let release!: (q: Quote) => void;
    quoteAnswer = () => new Promise<Quote>((r) => (release = r));
    // a second region changes the quote key
    config.deliveryAreas.push({ id: 2, name: 'Uptown', fee_cents: 0 });
    const sel = document.getElementById('co-areaId') as HTMLSelectElement;
    sel.innerHTML += '<option value="2">Uptown</option>';
    fireEvent.change(sel, { target: { value: '2' } });
    await waitFor(() => expect(placeButtons()[0]!.hasAttribute('disabled')).toBe(true));
    submit();
    expect(post.mock.calls.filter((c) => c[0] === '/orders')).toHaveLength(0);
    await act(async () => release(quote({ deliveryFeeCents: 0, totalCents: 4000 })));
    await ready();
    expect(placeButtons()[0]!.textContent).toContain('$40');
    config.deliveryAreas.pop();
  });

  it('typing a phone does not ask for a new quote on every key', async () => {
    setup();
    await ready();
    const quotes = () => post.mock.calls.filter((c) => c[0] === '/cart/quote').length;
    const before = quotes();
    const phone = document.getElementById('co-phone') as HTMLInputElement;
    for (const v of ['7', '70', '70 1', '70 12', '70 123 4', '70 123 45']) fireEvent.change(phone, { target: { value: v } });
    await new Promise((r) => setTimeout(r, 50));
    expect(quotes()).toBe(before);
  });
});

describe('P2.4 errors from the server', () => {
  it('lists every message in a summary, even without a field, and focuses the first field', async () => {
    setup();
    await ready();
    post.mockImplementation((path: string) =>
      path === '/cart/quote'
        ? quoteAnswer()
        : Promise.reject(
            new ApiError(400, 'validation_failed', 'Some fields are not valid.', [
              { path: 'street', message: 'Street is too short.' },
              { path: 'items.0.qty', message: 'Quantity is too high.' },
              { path: 'name', message: 'Enter your name.' },
            ]),
          ),
    );
    submit();
    const summary = await screen.findByText(/Please check these/);
    const box = summary.closest('#co-summary')!;
    expect(box.textContent).toContain('Full name: Enter your name.');
    expect(box.textContent).toContain('Street: Street is too short.');
    expect(box.textContent).toContain('Quantity is too high.'); // no field for it, still listed
    expect(document.activeElement?.id).toBe('co-name'); // first in page order, not the first the server listed
  });
});

describe('P2.5 no empty-cart flash after placing', () => {
  it('shows "Placing your order…" until the order page is there, and then the cart is empty', async () => {
    let finish!: () => void;
    const loader = () => new Promise<null>((r) => (finish = () => r(null)));
    setup({ loader });
    await ready();
    post.mockImplementation((path: string) => (path === '/cart/quote' ? quoteAnswer() : Promise.resolve({ number: 'ADL-1001', status: 'new', trackingToken: 'a'.repeat(24), totalCents: 4400 })));
    submit();
    await screen.findByText(/Placing your/);
    expect(screen.queryByText(/Your cart is/)).toBeNull();
    expect(cart.get()).toHaveLength(0);
    await act(async () => finish());
    await screen.findByText('ORDER PAGE');
  });
});

describe('P2.6 and P2.7 retries', () => {
  it('"too fast" is retried once on its own, with the time that has really passed', async () => {
    setup();
    await ready();
    const orders: Array<{ fillMs: number }> = [];
    post.mockImplementation((path: string, body: { fillMs: number }) => {
      if (path === '/cart/quote') return quoteAnswer();
      orders.push(body);
      return orders.length === 1 ? Promise.reject(new ApiError(400, 'too_fast', 'One moment', { retryAfterMs: 150 })) : Promise.resolve({ number: 'ADL-1001', status: 'new', trackingToken: 'b'.repeat(24), totalCents: 4400 });
    });
    submit();
    await screen.findByText('ORDER PAGE', undefined, { timeout: 3000 });
    expect(orders).toHaveLength(2);
    expect(orders[1]!.fillMs).toBeGreaterThanOrEqual(orders[0]!.fillMs + 100);
    expect(screen.queryByText(/One moment/)).toBeNull();
  });

  it('the same key with a different order asks before placing a new one, with a new key', async () => {
    setup();
    await ready();
    const keys: string[] = [];
    post.mockImplementation((path: string, _b: unknown, headers?: Record<string, string>) => {
      if (path === '/cart/quote') return quoteAnswer();
      keys.push(headers!['Idempotency-Key']!);
      return keys.length === 1 ? Promise.reject(new ApiError(409, 'idempotency_mismatch', 'different', { number: 'ADL-1234' })) : Promise.resolve({ number: 'ADL-1235', status: 'new', trackingToken: 'c'.repeat(24), totalCents: 4400 });
    });
    submit();
    await screen.findByText(/Your first order went through \(ADL-1234\)/);
    expect(screen.getByText(/Place this as a new order\?/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Place as a new order' }));
    await screen.findByText('ORDER PAGE');
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });
});

describe('P2.8 and P2.9 the quote decides', () => {
  it('the free-delivery hint is the server number; none when it is 0 or null', async () => {
    setup();
    expect(await screen.findByText(/Add \$20 more for free delivery/)).toBeTruthy();
  });
  it('no hint when the server says it does not apply', async () => {
    quoteAnswer = () => Promise.resolve(quote({ freeDeliveryRemainingCents: null }));
    setup();
    await ready();
    expect(screen.queryByText(/more for free delivery/)).toBeNull();
  });
  it('a region the server no longer has: a message, no "Free", the order button locked, config refreshed', async () => {
    quoteAnswer = () => Promise.resolve(quote({ deliveryAreaChosen: false, deliveryFeeCents: 0, totalCents: 4000 }));
    setup();
    await screen.findAllByText(/isn't available any more/);
    expect(screen.queryByText('Free')).toBeNull();
    expect(screen.getByText('Choose another region')).toBeTruthy();
    expect(placeButtons()[0]!.hasAttribute('disabled')).toBe(true);
    await waitFor(() => expect(get).toHaveBeenCalledWith('/store/config', undefined, expect.anything()));
  });
});
