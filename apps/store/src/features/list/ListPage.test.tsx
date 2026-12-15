// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { listFiltersFromUrl, listQuery } from '../../data/queries.ts';
import type { Card, StoreConfig } from '../../data/types.ts';
import ListPage from './ListPage.tsx';

beforeAll(() => {
  // jsdom has no matchMedia
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

const card = (id: number): Card => ({ id, title: `Piece ${id}`, slug: `piece-${id}`, category: 'Hoodies', priceCents: 4000, originalPriceCents: null, badge: null, promotionEndsAt: null, soldOut: false, image: null });
const config = {
  store: { name: 'Adlouni', whatsappNumber: '', currency: 'USD', contactEmail: '' },
  topBarText: '',
  freeDeliveryThresholdCents: null,
  categories: [
    { id: 1, parent_id: null, name: 'Hoodies', slug: 'hoodies', blurb: null, image: null, cover: { small: '/c-400.jpg', medium: '/c-800.jpg', large: '/c-1600.jpg' }, product_count: 61 },
  ],
  saleOn: false,
  deliveryAreas: [],
  sizes: [],
  colours: [],
} as StoreConfig;

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}

function setup(url: string, page: { items: Card[]; nextCursor: string | null; total?: number } = { items: [card(1), card(2)], nextCursor: null, total: 2 }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['config'], config);
  const u = new URL(url, 'http://x');
  qc.setQueryData(['products', listQuery(listFiltersFromUrl(u.pathname, u.searchParams))], { pages: [page], pageParams: [null] });
  const element = (
    <>
      <ListPage />
      <Where />
    </>
  );
  const router = createMemoryRouter(
    [
      { path: '/c/:slug', element },
      { path: '/sale', element },
    ],
    { initialEntries: [url] },
  );
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, qc };
}

describe('ListPage', () => {
  it('an unknown category shows the 404 page, not "New pieces are on their way" (P8.6)', () => {
    setup('/c/nope');
    expect(screen.getByText('Page not found', { selector: '.eyebrow' })).toBeTruthy();
    expect(screen.queryByText(/on their way/)).toBeNull();
  });

  it('a known category lists its pieces, with the total by the heading and "Showing N of T"', () => {
    setup('/c/hoodies', { items: [card(1), card(2)], nextCursor: 'more', total: 61 });
    expect(screen.getAllByText('Piece 1').length).toBeGreaterThan(0);
    expect(document.querySelector('h1 sup')?.textContent).toBe('61');
    expect(screen.getByText('Showing 2 of 61')).toBeTruthy();
    expect(document.querySelector('.lcount')?.textContent).toBe('61 pieces');
  });

  it('the category rail uses a piece photo (cover) and the piece count when the category has no photo of its own (P8.10)', () => {
    setup('/c/hoodies');
    const lcat = document.querySelector('.lcats .lcat')!;
    expect(lcat.querySelector('img')?.getAttribute('src') ?? lcat.querySelector('img')?.getAttribute('srcset')).toMatch(/c-/);
    expect(lcat.querySelector('.muted.num')?.textContent).toBe('61');
  });

  it('/sale/ with a trailing slash is the sale page, not the whole catalogue (P8.5)', () => {
    setup('/sale/');
    expect(document.querySelector('h1')?.textContent).toMatch(/Sale/);
    expect(document.querySelector('.crumb')?.textContent).toContain('Sale');
  });

  it('a sort the page does not know (?sort=popular) shows newest first', () => {
    setup('/c/hoodies?sort=popular');
    expect((document.querySelector('.lsort select') as HTMLSelectElement).value).toBe('newest');
  });

  it('sorting is a step in the history; going back undoes it (P8.2)', async () => {
    const { router } = setup('/c/hoodies');
    const select = document.querySelector('.lsort select') as HTMLSelectElement;
    await act(async () => void fireEvent.change(select, { target: { value: 'price_asc' } }));
    expect(screen.getByTestId('where').textContent).toBe('/c/hoodies?sort=price_asc');
    await act(async () => void router.navigate(-1));
    expect(screen.getByTestId('where').textContent).toBe('/c/hoodies');
  });

  it('a filter chip removal is a history step too', async () => {
    const { router } = setup('/c/hoodies?stock=1');
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Remove filter In stock' })));
    expect(screen.getByTestId('where').textContent).toBe('/c/hoodies');
    await act(async () => void router.navigate(-1));
    expect(screen.getByTestId('where').textContent).toBe('/c/hoodies?stock=1');
  });

  it('the choice 2 / 3 / 4 is read after mount and the grid follows it (P8.1)', () => {
    sessionStorage.setItem('adl:grid', '2');
    setup('/c/hoodies');
    expect((document.querySelector('.pgrid') as HTMLElement).style.getPropertyValue('--cols')).toBe('2');
    expect(document.querySelector('.pgrid')?.classList.contains('pgrid-n')).toBe(true);
    expect(document.querySelector('.lview [aria-pressed="true"]')?.getAttribute('aria-label')).toBe('2 per row');
  });

  it('a failed "Load more" is said inline with a Try again button (P8.4)', async () => {
    const { qc } = setup('/c/hoodies', { items: [card(1)], nextCursor: 'next', total: 5 });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Load more' })));
    await screen.findByText(/Couldn.t load more/);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    fetchSpy.mockRestore();
    qc.clear();
  });
});
