import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { qk } from '../../data/keys.ts';
import type { Category } from '../../domain/catalog.ts';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { makeClient, mockMedia } from '../../test-utils.tsx';
import CategoriesPage, { categoryGroups, categoryOrderIds } from './CategoriesPage.tsx';

const cat = (id: number, name: string, over: Partial<Category> = {}): Category => ({
  id,
  parent_id: null,
  name,
  slug: name.toLowerCase(),
  blurb: null,
  image_key: null,
  image: null,
  sort_order: id,
  is_visible: true,
  updated_at: '2026-12-01T10:00:00.000Z',
  product_count: 0,
  ...over,
});

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

function page(items: Category[]) {
  const client = makeClient();
  client.setQueryData(qk.categories, items);
  return client;
}

describe('sub-categories can be reordered (P3.11)', () => {
  const all = [cat(1, 'Men', { sort_order: 1 }), cat(2, 'Shirts', { parent_id: 1, sort_order: 2 }), cat(3, 'Jeans', { parent_id: 1, sort_order: 3 }), cat(4, 'Women', { sort_order: 4 }), cat(5, 'Dresses', { parent_id: 4, sort_order: 5 })];

  it('groups children under their parent in store-menu order, and the order sent keeps each group together', () => {
    const groups = categoryGroups(all);
    expect(groups.map((g) => [g.id, g.children.map((c) => c.id)])).toEqual([[1, [2, 3]], [4, [5]]]);
    // dragging Jeans above Shirts inside Men
    const next = groups.map((g) => (g.id === 1 ? { ...g, children: [g.children[1]!, g.children[0]!] } : g));
    expect(categoryOrderIds(next)).toEqual([1, 3, 2, 4, 5]);
  });

  it('every sub-category has its own drag handle, next to the one of each top-level category', async () => {
    renderRoute(<CategoriesPage />, { client: page(all) });
    expect(await screen.findAllByRole('button', { name: 'Drag to reorder' })).toHaveLength(5);
    // the sub-categories sit in their own list inside the group
    const men = screen.getByText('Men').closest('li')!;
    expect(within(men).getAllByRole('list')).toHaveLength(1);
    expect(within(men).getAllByRole('button', { name: 'Drag to reorder' })).toHaveLength(3);
  });
});

describe('delete buttons (P9.1)', () => {
  it('are disabled with the reason while products or sub-categories are in the way', async () => {
    renderRoute(<CategoriesPage />, { client: page([cat(1, 'Men', { product_count: 0 }), cat(2, 'Shirts', { parent_id: 1, product_count: 3 }), cat(3, 'Hats', { product_count: 2 }), cat(4, 'Empty')]) });
    expect(await screen.findByRole('button', { name: 'Delete Shirts' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete Shirts' })).toHaveAttribute('title', expect.stringMatching(/3 products are in it/));
    expect(screen.getByRole('button', { name: 'Delete Men' })).toBeDisabled(); // has a sub-category
    expect(screen.getByRole('button', { name: 'Delete Hats' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete Empty' })).toBeEnabled();
  });

  it('delete asks first, then calls DELETE', async () => {
    const api = mockApi({ 'DELETE /categories/4': { status: 204 } });
    renderRoute(<CategoriesPage />, { client: page([cat(4, 'Empty')]) });
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Empty' }));
    expect(await screen.findByText('Delete Empty?')).toBeInTheDocument();
    expect(api.count('DELETE /categories/4')).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Delete category' }));
    await waitFor(() => expect(api.count('DELETE /categories/4')).toBe(1));
  });
});

describe('a failed picture upload keeps the saved category (P3.2)', () => {
  it('saving again after a failed upload uploads the photo only: one category, no stale-record error', async () => {
    let uploads = 0;
    const api = mockApi({
      'POST /categories': { status: 201, body: cat(9, 'Coats', { updated_at: '2026-12-15T10:00:00.000Z' }) },
      'PATCH /categories/9': { status: 200, body: cat(9, 'Coats') },
      'PUT /categories/9/image': () => (++uploads === 1 ? { status: 500, body: { error: { code: 'server_error', message: 'Image service is busy.' } } } : { status: 200, body: {} }),
    });
    renderRoute(<CategoriesPage />, { client: page([cat(1, 'Men')]) });
    await userEvent.click(await screen.findByRole('button', { name: 'New category' }));
    await userEvent.type(await screen.findByLabelText('Name'), 'Coats');
    const file = new File(['x'], 'coat.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Choose a picture'), { target: { files: [file] } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Category saved, but the photo didn't upload: try again/)).toBeInTheDocument();
    expect(api.count('POST /categories')).toBe(1);
    // try again: only the photo goes up
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.count('PUT /categories/9/image')).toBe(2));
    expect(api.count('POST /categories')).toBe(1);
    expect(api.count('PATCH /categories/9')).toBe(0);
  });

  it('a changed field on the retry patches the saved category with its ETag instead of creating another', async () => {
    let uploads = 0;
    const api = mockApi({
      'POST /categories': { status: 201, body: cat(9, 'Coats', { updated_at: '2026-12-15T10:00:00.000Z' }) },
      'PATCH /categories/9': { status: 200, body: cat(9, 'Coats and Parkas', { updated_at: '2026-12-15T10:05:00.000Z' }) },
      'PUT /categories/9/image': () => (++uploads === 1 ? { status: 500, body: { error: { code: 'server_error', message: 'busy' } } } : { status: 200, body: {} }),
    });
    renderRoute(<CategoriesPage />, { client: page([]) });
    await userEvent.click(await screen.findByRole('button', { name: 'Create the first one' }));
    await userEvent.type(await screen.findByLabelText('Name'), 'Coats');
    fireEvent.change(screen.getByLabelText('Choose a picture'), { target: { files: [new File(['x'], 'c.jpg', { type: 'image/jpeg' })] } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/photo didn't upload/);
    await userEvent.type(screen.getByLabelText('Name'), ' and Parkas');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.count('PATCH /categories/9')).toBe(1));
    expect(api.count('POST /categories')).toBe(1);
    const patch = api.calls.find((c) => c.key === 'PATCH /categories/9')!;
    expect((patch.init!.headers as Record<string, string>)['If-Match']).toBe(`W/"${Date.parse('2026-12-15T10:00:00.000Z')}"`);
  });
});
