import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderRoute } from '../../test-router.tsx';
import { mockMedia } from '../../test-utils.tsx';
import { PhotoManager } from './PhotoManager.tsx';
import type { ProductDetail } from './types.ts';

const urls = (n: number) => ({ small: `/m/${n}-400.webp`, medium: `/m/${n}-800.webp`, large: `/m/${n}-1600.webp` });
const photo = (id: number, sort: number, over: Partial<ProductDetail['photos'][number]> = {}): ProductDetail['photos'][number] => ({ id, colour_id: null, kind: 'product', width: 400, height: 500, sort_order: sort, is_cover: false, urls: urls(id), ...over });
// sort_order values are not the position: the third photo has sort_order 7 (older photos were deleted)
const product = {
  id: 5,
  colours: [{ id: 10, name: 'Navy', hex: '#112244', sort_order: 1 }],
  photos: [photo(1, 2, { is_cover: true }), photo(2, 4, { kind: 'lifestyle' }), photo(3, 7, { colour_id: 10 })],
} as unknown as ProductDetail;

beforeEach(() => {
  mockMedia(true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

describe('photo manager', () => {
  it('alt text counts the photo\'s place in the list, not its stored sort number (P3.17)', () => {
    mockApi({});
    renderRoute(<PhotoManager product={product} canEdit />);
    expect(screen.getAllByRole('img').map((i) => i.getAttribute('alt'))).toEqual(['Photo 1', 'Photo 2, worn by a model', 'Photo 3, Navy']);
  });

  it('a worn photo has no "Make cover" in its menu; a product shot has (P3.13)', async () => {
    mockApi({});
    renderRoute(<PhotoManager product={product} canEdit />);
    const menus = screen.getAllByRole('button', { name: 'Photo actions' });
    await userEvent.click(menus[1]!);
    expect(await screen.findByRole('menuitem', { name: 'Mark as product shot' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Make cover' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(menus[2]!);
    expect(await screen.findByRole('menuitem', { name: 'Make cover' })).toBeInTheDocument();
  });

  it('the "Worn by a model" switch sends kind=lifestyle with the upload, and it is off (a product shot) by default', async () => {
    const api = mockApi({ 'POST /products/5/photos': { status: 201, body: product } });
    const { container } = renderRoute(<PhotoManager product={product} canEdit />);
    const input = container.querySelector<HTMLInputElement>('input[type=file]')!;
    fireEvent.change(input, { target: { files: [new File(['a'], 'a.png', { type: 'image/png' })] } });
    await waitFor(() => expect(api.count('POST /products/5/photos')).toBe(1));
    const first = (api.calls[0]!.init!.body as FormData);
    expect(first.get('kind')).toBeNull(); // the API's default is a product shot
    await userEvent.click(screen.getByRole('switch', { name: /Worn by a model/ }));
    fireEvent.change(input, { target: { files: [new File(['b'], 'b.png', { type: 'image/png' })] } });
    await waitFor(() => expect(api.count('POST /products/5/photos')).toBe(2));
    expect((api.calls[1]!.init!.body as FormData).get('kind')).toBe('lifestyle');
  });
});
