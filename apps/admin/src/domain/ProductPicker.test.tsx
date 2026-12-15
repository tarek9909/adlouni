import { QueryClient } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { qk } from '../data/keys.ts';
import { mockApi, renderRoute } from '../test-router.tsx';
import { makeClient, mockMedia } from '../test-utils.tsx';
import { ProductPicker } from './ProductPicker.tsx';

const detail = () => ({
  id: 5,
  title: 'Linen Shirt',
  price_cents: 4000,
  colours: [{ id: 10, name: 'Navy', hex: '#112244' }],
  sizes: [{ id: 1, label: 'S' }, { id: 2, label: 'M' }],
  stock: [
    { colour_id: 10, size_id: 1, available: 4 },
    { colour_id: 10, size_id: 2, available: 4 },
    { colour_id: null, size_id: 1, available: 0 },
  ],
});

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

describe('product picker (P3.14)', () => {
  it('keeps the chosen size when the product is refetched (the window regained focus)', async () => {
    mockApi({
      'GET /products': { body: { items: [{ id: 5, title: 'Linen Shirt', category: 'Shirts', stock_available: 8, price_cents: 4000, cover: null }] } },
      'GET /products/5': () => ({ body: detail(), headers: { ETag: 'W/"1"' } }),
    });
    const client: QueryClient = makeClient();
    renderRoute(<ProductPicker open onOpenChange={() => {}} onPick={() => {}} />, { client });
    await userEvent.click(await screen.findByText('Linen Shirt'));
    const m = await screen.findByRole('button', { name: 'M' });
    await userEvent.click(m);
    expect(m).toHaveAttribute('aria-pressed', 'true');
    // a refetch hands back a new object for the same product
    await act(async () => {
      await client.refetchQueries({ queryKey: qk.products.detail(5) });
    });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(screen.getByRole('button', { name: 'M' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does not offer "No colour" for a product that has colours when no-colour stock is 0', async () => {
    mockApi({
      'GET /products': { body: { items: [{ id: 5, title: 'Linen Shirt', category: 'Shirts', stock_available: 8, price_cents: 4000, cover: null }] } },
      'GET /products/5': () => ({ body: detail(), headers: { ETag: 'W/"1"' } }),
    });
    renderRoute(<ProductPicker open onOpenChange={() => {}} onPick={() => {}} />, { client: makeClient() });
    await userEvent.click(await screen.findByText('Linen Shirt'));
    await screen.findByRole('button', { name: 'M' });
    expect(screen.queryByRole('option', { name: 'No colour' })).not.toBeInTheDocument();
  });
});
