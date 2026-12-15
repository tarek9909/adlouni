// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Card } from '../data/types.ts';

// the Link's viewTransition prop is not in the page's HTML: a stand-in link shows it
vi.mock('react-router', async (orig) => ({
  ...(await orig<typeof import('react-router')>()),
  Link: ({ viewTransition, to, children, ...rest }: { viewTransition?: boolean; to: string; children?: React.ReactNode }) => (
    <a href={to} data-vt={String(viewTransition)} {...(rest as object)}>
      {children}
    </a>
  ),
}));
const { ProductCard } = await import('./ProductCard.tsx');

afterEach(cleanup);
const card: Card = { id: 1, title: 'Tee', slug: 'tee', category: 'Tees', priceCents: 3000, originalPriceCents: null, badge: null, promotionEndsAt: null, soldOut: false, image: null };
const matchMedia = (reduce: boolean) =>
  (window.matchMedia = ((q: string) => ({ matches: reduce && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia);

describe('card links and the page transition (P7.5)', () => {
  it('use the photo transition normally', () => {
    matchMedia(false);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProductCard p={card} />
      </QueryClientProvider>,
    );
    expect([...document.querySelectorAll('a')].map((a) => a.dataset.vt)).toEqual(['true', 'true']);
  });
  it('skip it for visitors who ask for reduced motion', () => {
    matchMedia(true);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProductCard p={card} />
      </QueryClientProvider>,
    );
    expect([...document.querySelectorAll('a')].map((a) => a.dataset.vt)).toEqual(['false', 'false']);
  });
});
