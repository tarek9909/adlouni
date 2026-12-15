// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cart } from '../../data/cart.ts';
import type { Product } from '../../data/types.ts';
import { BuyBox } from './BuyBox.tsx';

const product = {
  id: 1,
  title: 'Linen Tee',
  slug: 'linen-tee',
  priceCents: 4000,
  originalPriceCents: null,
  badge: null,
  sizes: [{ id: 3, label: 'M' }],
  colours: [{ id: 2, name: 'Black', hex: '#111111' }],
  availability: [{ colourId: 2, sizeId: 3, inStock: true, left: 3 }],
  photos: [],
} as unknown as Product;

beforeAll(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
});
beforeEach(() => cart.clear());
afterEach(cleanup);

const inCart = (qty: number) => cart.add({ productId: 1, colourId: 2, sizeId: 3, qty, title: 'Linen Tee', slug: 'linen-tee', colour: 'Black', size: 'M', image: null });

describe('P2.13 the product page counts what the cart holds', () => {
  it('with 2 of the last 3 in the cart, only one more can be chosen', () => {
    inCart(2);
    render(<BuyBox p={product} colourId={2} onColour={() => {}} full />);
    fireEvent.click(screen.getByRole('radio', { name: /^M/ }));
    const plus = screen.getByRole('button', { name: 'One more' });
    expect(plus.hasAttribute('disabled')).toBe(true); // 1 is the most: 3 left minus 2 in the cart
    fireEvent.click(screen.getByRole('button', { name: /Add to cart/ }));
    expect(cart.get()[0]!.qty).toBe(3);
  });

  it('with all of them in the cart, adding is closed and says why', () => {
    inCart(3);
    render(<BuyBox p={product} colourId={2} onColour={() => {}} full />);
    fireEvent.click(screen.getByRole('radio', { name: /^M/ }));
    const add = screen.getByRole('button', { name: 'Already in your cart' });
    expect(add.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('All 3 left are in your cart')).toBeTruthy();
    expect(cart.get()[0]!.qty).toBe(3);
  });

  it('with an empty cart up to the 3 left can be chosen', () => {
    render(<BuyBox p={product} colourId={2} onColour={() => {}} full />);
    fireEvent.click(screen.getByRole('radio', { name: /^M/ }));
    const plus = screen.getByRole('button', { name: 'One more' });
    fireEvent.click(plus);
    fireEvent.click(plus);
    expect(plus.hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: /Add to cart · \$120/ })).toBeTruthy();
  });
});
