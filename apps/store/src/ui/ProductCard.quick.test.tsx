// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card } from '../data/types.ts';

const add = vi.fn();
vi.mock('../data/cart.ts', () => ({ cart: { add: (...a: unknown[]) => add(...a) } }));
vi.mock('../app/ui-state.ts', () => ({ panels: { set: vi.fn() } }));
vi.mock('react-router', async (orig) => ({
  ...(await orig<typeof import('react-router')>()),
  Link: ({ viewTransition: _v, to, children, ...rest }: { viewTransition?: boolean; to: string; children?: React.ReactNode }) => (
    <a href={to} {...(rest as object)}>
      {children}
    </a>
  ),
}));
const { ProductCard } = await import('./ProductCard.tsx');

beforeEach(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  add.mockClear();
});

const img = (n: string) => ({ small: `/media/${n}-400.webp`, medium: `/media/${n}-800.webp`, large: `/media/${n}-1600.webp` });

describe('quick add puts the photo of the colour it added in the cart (P2.14)', () => {
  it('uses the colour photo from quick.image, not the card photo', () => {
    const card: Card = {
      id: 1,
      title: 'Tee',
      slug: 'tee',
      priceCents: 3000,
      originalPriceCents: null,
      badge: null,
      promotionEndsAt: null,
      soldOut: false,
      image: img('black'),
      quick: { colourId: 7, colour: 'Navy', image: img('navy'), sizes: [{ id: 3, label: 'M', inStock: true }] },
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProductCard p={card} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add size M' }));
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ colourId: 7, colour: 'Navy', image: '/media/navy-400.webp' }));
  });

  it('falls back to the card photo for an older server that sends no quick.image', () => {
    const card: Card = {
      id: 1,
      title: 'Tee',
      slug: 'tee',
      priceCents: 3000,
      originalPriceCents: null,
      badge: null,
      promotionEndsAt: null,
      soldOut: false,
      image: img('black'),
      quick: { colourId: 7, colour: 'Navy', sizes: [{ id: 3, label: 'M', inStock: true }] },
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProductCard p={card} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add size M' }));
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ image: '/media/black-400.webp' }));
  });
});
