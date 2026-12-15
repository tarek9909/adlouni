import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { qk } from '../../data/keys.ts';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import { etagOf, storeProduct } from './actions.ts';
import ProductPage from './ProductPage.tsx';
import type { ProductDetail } from './types.ts';

const product = (over: Partial<ProductDetail> = {}): ProductDetail => ({
  id: 5,
  title: 'Linen Shirt',
  slug: 'linen-shirt',
  description: null,
  fabric_care: null,
  category_id: 1,
  size_set_id: 1,
  price_cents: 4000,
  cost_cents: null,
  status: 'draft',
  is_featured: false,
  size_guide_on: false,
  size_chart_id: null,
  published_at: null,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-10T10:00:00.000Z',
  sizes: [{ id: 1, label: 'S', sort_order: 1 }, { id: 2, label: 'M', sort_order: 2 }],
  colours: [{ id: 10, name: 'Navy', hex: '#112244', sort_order: 1 }],
  photos: [],
  stock: [
    { id: 1, colour_id: 10, size_id: 1, on_hand: 3, reserved: 0, available: 3 },
    { id: 2, colour_id: 10, size_id: 2, on_hand: 5, reserved: 0, available: 5 },
  ],
  size_set_lock: 'stock',
  ...over,
});

function open(p = product()) {
  const api = mockApi({});
  const client = makeClient();
  client.setQueryData(qk.products.detail(p.id), { data: p, etag: etagOf(p) });
  client.setQueryData(qk.categories, [{ id: 1, parent_id: null, name: 'Shirts', slug: 'shirts', blurb: null, image_key: null, image: null, sort_order: 1, is_visible: true, updated_at: '2026-12-01T10:00:00.000Z', product_count: 1 }]);
  client.setQueryData(qk.sizeSets, [{ id: 1, name: 'Clothing', updated_at: '2026-12-01T10:00:00.000Z', sizes: [{ id: 1, size_set_id: 1, label: 'S', sort_order: 1 }, { id: 2, size_set_id: 1, label: 'M', sort_order: 2 }] }]);
  client.setQueryData(qk.sizeCharts, []);
  const view = renderRoute(<ProductPage />, { path: '/products/:id', route: `/products/${p.id}`, client });
  return { ...view, api };
}

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
});

describe('product page: visibility (P3.1)', () => {
  it('shows Published / Draft / Hidden and Featured, and saves the choice', async () => {
    const { api, client } = open();
    const group = await screen.findByRole('radiogroup', { name: 'Visibility' });
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Published', 'Draft', 'Hidden']);
    expect(screen.getByRole('switch', { name: /Featured/ })).toBeInTheDocument();
    const saved = product({ status: 'hidden', updated_at: '2026-12-11T10:00:00.000Z' });
    api.calls.length = 0;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(saved), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    await userEvent.click(within(group).getByRole('radio', { name: 'Hidden' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Save product' }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const [url, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/products/5');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ status: 'hidden' });
    expect((init.headers as Record<string, string>)['If-Match']).toBe(etagOf(product()));
    void client;
  });
});

describe('product page: own saves are not "someone else saved" (P3.7)', () => {
  it('saving stock while the price is being edited shows no banner and keeps the typed price', async () => {
    const { client } = open();
    const price = await screen.findByLabelText('Price');
    await userEvent.clear(price);
    await userEvent.type(price, '55');
    expect(screen.getByRole('button', { name: 'Save product' })).toBeInTheDocument();
    // a stock save of your own: updated_at moves, stock changes, the main fields do not
    act(() => storeProduct(client, product({ updated_at: '2026-12-12T10:00:00.000Z', stock: [{ id: 1, colour_id: 10, size_id: 1, on_hand: 9, reserved: 0, available: 9 }, { id: 2, colour_id: 10, size_id: 2, on_hand: 5, reserved: 0, available: 5 }] })));
    expect(screen.queryByText(/Someone else saved/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Price')).toHaveValue('55');
  });

  it('a real change of the main fields by someone else still warns', async () => {
    const { client } = open();
    const price = await screen.findByLabelText('Price');
    await userEvent.clear(price);
    await userEvent.type(price, '55');
    act(() => storeProduct(client, product({ updated_at: '2026-12-12T10:00:00.000Z', price_cents: 6000 })));
    expect(await screen.findByText(/Someone else saved this product/)).toBeInTheDocument();
    expect(screen.getByLabelText('Price')).toHaveValue('55'); // the typed price is kept until "Load their version"
  });
});

describe('product page: one save bar and the unsaved guard (P3.8)', () => {
  it('typed stock and an edited price are saved from one bar, with both buttons; leaving asks first', async () => {
    const { router } = open();
    const cell = await screen.findByLabelText('Navy S on hand');
    fireEvent.change(cell, { target: { value: '12' } });
    expect(await screen.findByRole('button', { name: 'Save stock' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save product' })).not.toBeInTheDocument();
    const price = screen.getByLabelText('Price');
    await userEvent.clear(price);
    await userEvent.type(price, '45');
    expect(screen.getByRole('button', { name: 'Save product' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Save stock' })).toHaveLength(1);
    await act(async () => {
      void router.navigate('/products');
    });
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
  });

  it('typed stock alone also blocks leaving', async () => {
    const { router } = open();
    fireEvent.change(await screen.findByLabelText('Navy M on hand'), { target: { value: '1' } });
    await act(async () => {
      void router.navigate('/products');
    });
    expect(await screen.findByText('Leave without saving?')).toBeInTheDocument();
  });
});

describe('product page: size set (P3.4) and rename hint (P3.16)', () => {
  it('explains why the size set cannot change while there is stock, and tells that a rename changes the address', async () => {
    open();
    expect(await screen.findByText(/only while nothing is in stock/)).toBeInTheDocument();
    expect(screen.getByLabelText('Size set')).toBeDisabled();
    expect(screen.getByText(/Changing the name changes the page address/)).toBeInTheDocument();
  });

  it('is changeable when nothing locks it', async () => {
    open(product({ size_set_lock: null }));
    expect(await screen.findByLabelText('Size set')).toBeEnabled();
  });
});

describe('first colour of an uncoloured product (P3.3)', () => {
  const plain = () =>
    product({
      colours: [],
      stock: [
        { id: 1, colour_id: null, size_id: 1, on_hand: 4, reserved: 0, available: 4 },
        { id: 2, colour_id: null, size_id: 2, on_hand: 8, reserved: 0, available: 8 },
      ],
    });

  it('says that the stock moves onto the colour before adding it, and only then calls the API', async () => {
    const withColour = { ...product(), movedStock: { colour: 'Navy', pieces: 12 } };
    open(plain());
    const api = mockApi({ 'POST /products/5/colours': { status: 201, body: withColour } });
    await userEvent.type(await screen.findByPlaceholderText('Add a colour'), 'Navy');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Add Navy as the first colour?')).toBeInTheDocument();
    expect(screen.getByText(/The 12 pieces in stock will become Navy/)).toBeInTheDocument();
    expect(api.count('POST /products/5/colours')).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Add colour' }));
    await waitFor(() => expect(api.count('POST /products/5/colours')).toBe(1));
  });

  it('an uncoloured product with no stock adds the colour straight away', async () => {
    open(product({ colours: [], stock: [{ id: 1, colour_id: null, size_id: 1, on_hand: 0, reserved: 0, available: 0 }] }));
    const api = mockApi({ 'POST /products/5/colours': { status: 201, body: product() } });
    await userEvent.type(await screen.findByPlaceholderText('Add a colour'), 'Navy');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(api.count('POST /products/5/colours')).toBe(1));
  });
});

describe('removing the last colour (P3.5)', () => {
  it('is allowed, with a confirm that says what happens', async () => {
    open();
    const api = mockApi({ 'DELETE /products/5/colours/10': { body: product({ colours: [] }) } });
    const remove = await screen.findByRole('button', { name: 'Remove Navy' });
    expect(remove).toBeEnabled();
    await userEvent.click(remove);
    expect(await screen.findByText(/This is the only colour/)).toBeInTheDocument();
    expect(screen.getByText(/8 pieces counted for Navy/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove colour' }));
    await waitFor(() => expect(api.count('DELETE /products/5/colours/10')).toBe(1));
  });
});

describe('stock grid edits (P3.6)', () => {
  it('numbers typed in a size that is then unticked do not come along; the save still works', async () => {
    const { client } = open(product({ size_set_lock: null }));
    const api = mockApi({ 'PUT /products/5/stock': { body: product() } });
    fireEvent.change(await screen.findByLabelText('Navy M on hand'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('Navy S on hand'), { target: { value: '7' } });
    expect(screen.getByText(/2 stock cells/)).toBeInTheDocument();
    // size M is unticked and the server's answer no longer has it
    act(() => storeProduct(client, product({ updated_at: '2026-12-12T10:00:00.000Z', sizes: [{ id: 1, label: 'S', sort_order: 1 }], stock: [{ id: 1, colour_id: 10, size_id: 1, on_hand: 3, reserved: 0, available: 3 }] })));
    expect(await screen.findByText(/1 stock cell$/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save stock' }));
    await waitFor(() => expect(api.count('PUT /products/5/stock')).toBe(1));
    const body = JSON.parse(String(api.calls.find((c) => c.key === 'PUT /products/5/stock')!.init!.body));
    expect(body.items).toEqual([{ colourId: 10, sizeId: 1, set: 7 }]);
  });

  it('a cleared box is marked "Enter a number" and only blocks itself', async () => {
    open();
    const api = mockApi({ 'PUT /products/5/stock': { body: product() } });
    fireEvent.change(await screen.findByLabelText('Navy S on hand'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Navy M on hand'), { target: { value: '9' } });
    expect(screen.getByLabelText('Navy S on hand')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter a number')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save stock' }));
    await waitFor(() => expect(api.count('PUT /products/5/stock')).toBe(1));
    const body = JSON.parse(String(api.calls.find((c) => c.key === 'PUT /products/5/stock')!.init!.body));
    expect(body.items).toEqual([{ colourId: 10, sizeId: 2, set: 9 }]);
    // the empty box is still there, still marked
    await waitFor(() => expect(screen.getByLabelText('Navy S on hand')).toHaveAttribute('aria-invalid', 'true'));
  });
});
