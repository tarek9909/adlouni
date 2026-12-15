import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { qk } from '../../data/keys.ts';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import ProductsPage from './ProductsPage.tsx';

const row = (id: number, title: string, status: 'published' | 'draft' | 'hidden') => ({ id, title, slug: title.toLowerCase(), price_cents: 4000, status, is_featured: false, updated_at: '2026-12-01T10:00:00.000Z', category: 'Shirts', stock_available: 5, cover: null });

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

describe('products list: bulk bar (P3.1)', () => {
  it('has "Move to draft", which sends the bulk draft action for the selected products', async () => {
    const api = mockApi({
      'GET /products': { body: { items: [row(1, 'Alpha', 'published'), row(2, 'Beta', 'published')], nextCursor: null } },
      'POST /products/bulk': { body: { updated: 2 } },
    });
    const client = makeClient();
    client.setQueryData(qk.categories, []);
    renderRoute(<ProductsPage />, { client });
    await screen.findByText('Alpha');
    const boxes = screen.getAllByRole('checkbox');
    await userEvent.click(boxes[0]!); // select all on the page
    const draft = await screen.findByRole('button', { name: 'Move to draft' });
    await userEvent.click(draft);
    await waitFor(() => expect(api.count('POST /products/bulk')).toBe(1));
    const body = JSON.parse(String(api.calls.find((c) => c.key === 'POST /products/bulk')!.init!.body));
    expect(body.action).toBe('draft');
    expect(body.ids.sort()).toEqual([1, 2]);
    void within;
  });
});
