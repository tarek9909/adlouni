// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cart } from '../../data/cart.ts';
import { promoCode } from '../../data/code.ts';
import type { Quote, StoreConfig } from '../../data/types.ts';

const post = vi.hoisted(() => vi.fn());
vi.mock('../../data/api.ts', async (orig) => {
  const m = await orig<typeof import('../../data/api.ts')>();
  return { ...m, api: { ...m.api, post } };
});

import CartDrawer from './CartDrawer.tsx';
import { CodeBox } from './Summary.tsx';

const config = {
  store: { name: 'Adlouni', whatsappNumber: '', currency: 'USD', contactEmail: '' },
  topBarText: '',
  freeDeliveryThresholdCents: null,
  categories: [],
  saleOn: false,
  deliveryAreas: [],
  sizes: [],
  colours: [{ name: 'Black', hex: '#111111' }],
} as unknown as StoreConfig;

const lineQuote = (productId: number, available = 9) => ({ productId, colourId: 2, sizeId: 3, title: `Tee ${productId}`, colour: 'Black', size: 'M', qty: 2, unitPriceCents: 4000, originalUnitPriceCents: 4000, lineTotalCents: 8000, available });
const quote = (o: Partial<Quote> = {}): Quote => ({
  lines: [lineQuote(1), lineQuote(2)],
  subtotalCents: 16000,
  promoSavingsCents: 0,
  orderOfferCents: 0,
  code: { status: 'none' },
  deliveryFeeCents: 0,
  freeDeliveryRemainingCents: null,
  totalCents: 16000,
  deliveryAreaChosen: false,
  problems: [],
  ...o,
});
const add = (productId: number, qty = 2) => cart.add({ productId, colourId: 2, sizeId: 3, qty, title: `Tee ${productId}`, slug: `tee-${productId}`, colour: 'Black', size: 'M', image: null });

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
});
beforeEach(() => {
  cart.clear();
  promoCode.set('');
  localStorage.clear();
  post.mockReset().mockResolvedValue(quote());
});
afterEach(() => {
  cleanup();
  document.body.classList.remove('is-locked');
});

function drawer() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['config'], config);
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <CartDrawer open onClose={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('P2.11 a failed quote', () => {
  it('says so, with Try again, instead of a blank and a dead button', async () => {
    add(1);
    post.mockRejectedValueOnce(new Error('offline'));
    drawer();
    expect(await screen.findByText(/couldn’t update your total/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(/couldn’t update your total/)).toBeNull());
    expect((await screen.findAllByText('$160')).length).toBeGreaterThan(0);
  });
});

describe('P2.12 codes tied to a phone number', () => {
  it('sends the number saved at checkout with the drawer quote', async () => {
    localStorage.setItem('adl:details', JSON.stringify({ phone: '70 123 456' }));
    add(1);
    drawer();
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]![1]).toMatchObject({ phone: '+96170123456' });
  });
  it('without a saved number "wrong phone" is a neutral note, not an error', async () => {
    promoCode.set('MAYA10');
    post.mockResolvedValue(quote({ code: { status: 'rejected', reason: 'wrong_phone', message: 'This code belongs to a different phone number.' } }));
    add(1);
    drawer();
    expect(await screen.findByText('This code is checked against your number at checkout.')).toBeTruthy();
    expect(screen.queryByText(/different phone number/)).toBeNull();
    expect(document.querySelector('.code.is-bad')).toBeNull();
  });
  it('another rejection is still an error, with the rejected style (P7.16)', async () => {
    promoCode.set('OLD10');
    post.mockResolvedValue(quote({ code: { status: 'rejected', reason: 'expired', message: 'This code has expired.' } }));
    add(1);
    drawer();
    expect((await screen.findByText('This code has expired.')).getAttribute('role')).toBe('alert');
    expect(document.querySelector('.code.is-bad')).not.toBeNull();
  });
});

describe('P7.11 the cart drawer', () => {
  it('always shows the promo field, with no "Have a promo code?" toggle', async () => {
    add(1);
    drawer();
    expect(screen.getByLabelText('Promo code')).toBeTruthy();
    expect(screen.queryByText('Have a promo code?')).toBeNull();
  });

  it('shows the colour dot from the shop colours', async () => {
    add(1);
    drawer();
    const dot = document.querySelector<HTMLElement>('.cl-v .sw-s');
    expect(dot).not.toBeNull();
    expect(dot!.style.background).toMatch(/#111111|rgb\(17, 17, 17\)/);
  });

  it('removing a line moves focus to the line that took its place, and at the end to the drawer title', async () => {
    add(1);
    add(2);
    drawer();
    await screen.findAllByText('$160');
    await new Promise((r) => setTimeout(r, 120)); // the drawer puts focus on its Close button after 60 ms
    fireEvent.click(screen.getByRole('button', { name: 'Remove Tee 1' }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Tee 2'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Tee 2' }));
    await waitFor(() => expect(document.activeElement?.hasAttribute('data-cart-title')).toBe(true));
  });

  it('removing the promo code keeps focus in the code field', async () => {
    promoCode.set('SAVE10');
    add(1);
    drawer();
    const input = (await screen.findByLabelText('Promo code')) as HTMLInputElement;
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('');
  });
});

describe('P2.13 quantity stops at stock', () => {
  it('at the last piece "+" does nothing and the line says only N left', async () => {
    add(1, 2);
    post.mockResolvedValue(quote({ lines: [lineQuote(1, 2)] }));
    drawer();
    expect(await screen.findByText('Only 2 left in this size')).toBeTruthy();
    const plus = screen.getByRole('button', { name: /One more/ });
    expect(plus.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(plus);
    expect(cart.get()[0]!.qty).toBe(2);
  });
  it('below stock "+" works', async () => {
    add(1, 1);
    post.mockResolvedValue(quote({ lines: [{ ...lineQuote(1, 5), qty: 1 }] }));
    drawer();
    await screen.findByText('$80');
    fireEvent.click(screen.getByRole('button', { name: 'One more' }));
    expect(cart.get()[0]!.qty).toBe(2);
  });
});

describe('P2.15 the promo field id', () => {
  it('two code boxes on one page get different ids, each tied to its own label', () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <CodeBox q={undefined} />
        <CodeBox q={undefined} />
      </QueryClientProvider>,
    );
    const inputs = screen.getAllByLabelText('Promo code') as HTMLInputElement[];
    expect(inputs).toHaveLength(2);
    expect(inputs[0]!.id).not.toBe(inputs[1]!.id);
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
