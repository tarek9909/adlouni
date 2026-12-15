import type { QueryClient } from '@tanstack/react-query';
import { defineAction } from '../../data/actions.ts';
import { api, type WithEtag } from '../../data/api.ts';
import { qk } from '../../data/keys.ts';
import type { ColourAdded, ProductDetail } from './types.ts';

// product writes return the full product, which goes straight into the detail cache (storeProduct),
// so only lists are refetched
const productLists = ['products', 'list'] as const;
const listKeys = [productLists, ['products', 'picker'], qk.reports.all, qk.categories];
export const etagOf = (p: { updated_at: string }) => `W/"${Date.parse(p.updated_at)}"`;

/** Every product write returns the full product: put it straight into the cache (no refetch). */
export function storeProduct(qc: QueryClient, p: ProductDetail) {
  qc.setQueryData<WithEtag<ProductDetail>>(qk.products.detail(p.id), { data: p, etag: etagOf(p) });
}

export interface ProductBody {
  title: string;
  slug?: string;
  description: string | null;
  fabricCare: string | null;
  categoryId: number;
  sizeSetId: number;
  priceCents: number;
  costCents: number | null;
  status: 'draft' | 'published' | 'hidden';
  isFeatured: boolean;
  sizeGuideOn: boolean;
  sizeChartId: number | null;
  sizeIds?: number[];
  colours?: { name: string; hex: string; stock?: { sizeId: number; onHand: number }[] }[];
  uncolouredStock?: { sizeId: number; onHand: number }[];
}

export const createProduct = defineAction({
  id: 'products.create',
  area: 'products',
  level: 'edit',
  describe: (i: ProductBody) => `Create product “${i.title}”`,
  run: (i: ProductBody) => api.post<ProductDetail>('/products', i),
  invalidates: () => listKeys,
  success: (o) => `“${o.title}” created`,
});

export const updateProduct = defineAction({
  id: 'products.update',
  area: 'products',
  level: 'edit',
  describe: (i: { id: number; patch: Partial<ProductBody> }) => `Update product #${i.id}`,
  run: (i: { id: number; patch: Partial<ProductBody>; etag: string | null }) => api.patch<ProductDetail>(`/products/${i.id}`, i.patch, { ifMatch: i.etag }),
  // on success the new product is stored directly; on a conflict "Reload" refetches the detail too
  invalidates: (i, out) => (out ? listKeys : [...listKeys, qk.products.detail(i.id)]),
  success: () => 'Product saved',
});

export const setProductSizes = defineAction({
  id: 'products.sizes',
  area: 'products',
  level: 'edit',
  describe: (i: { id: number; sizeIds: number[] }) => `Offer ${i.sizeIds.length} sizes on product #${i.id}`,
  run: (i: { id: number; sizeIds: number[] }) => api.put<ProductDetail>(`/products/${i.id}/sizes`, { sizeIds: i.sizeIds }),
  invalidates: () => [productLists],
  success: false,
});

/** The toast after adding a colour; the first colour of an uncoloured product says where its stock went. */
export const addedText = (o: ColourAdded, name: string) => (o.movedStock?.pieces ? `${name} added. The ${o.movedStock.pieces} ${o.movedStock.pieces === 1 ? 'piece' : 'pieces'} in stock ${o.movedStock.pieces === 1 ? 'is' : 'are'} now ${name}` : `${name} added`);

export const addColour = defineAction({
  id: 'products.addColour',
  area: 'products',
  level: 'edit',
  describe: (i: { id: number; name: string; hex: string }) => `Add colour ${i.name}`,
  run: (i: { id: number; name: string; hex: string }) => api.post<ColourAdded>(`/products/${i.id}/colours`, { name: i.name, hex: i.hex }),
  invalidates: () => [productLists],
  success: (o, i) => addedText(o, i.name),
});

export const updateColour = defineAction({
  id: 'products.updateColour',
  area: 'products',
  level: 'edit',
  describe: (i: { id: number; colourId: number }) => `Edit colour #${i.colourId}`,
  run: (i: { id: number; colourId: number; name?: string; hex?: string; sortOrder?: number }) =>
    api.patch<ProductDetail>(`/products/${i.id}/colours/${i.colourId}`, { name: i.name, hex: i.hex, sortOrder: i.sortOrder }),
  invalidates: () => [productLists],
  success: false,
});

export const deleteColour = defineAction({
  id: 'products.deleteColour',
  area: 'products',
  level: 'edit',
  confirm: 'destructive',
  describe: (i: { id: number; colourId: number; name: string }) => `Remove colour ${i.name}`,
  run: (i: { id: number; colourId: number; name: string }) => api.del<ProductDetail>(`/products/${i.id}/colours/${i.colourId}`),
  invalidates: () => [productLists],
  success: (_o, i) => `${i.name} removed`,
});

export type StockChange = { colourId: number | null; sizeId: number; set?: number; add?: number };
export const saveStock = defineAction({
  id: 'products.stock',
  area: 'products',
  level: 'edit',
  describe: (i: { id: number; items: StockChange[] }) => `Update stock on ${i.items.length} sizes`,
  run: (i: { id: number; items: StockChange[] }) => api.put<ProductDetail>(`/products/${i.id}/stock`, { items: i.items }),
  invalidates: () => [productLists, qk.reports.all],
  success: () => 'Stock saved',
});

export const duplicateProduct = defineAction({
  id: 'products.duplicate',
  area: 'products',
  level: 'edit',
  describe: (i: { id: number; title: string; sizeSetId?: number }) => `Duplicate “${i.title}”`,
  run: (i: { id: number; title: string; sizeSetId?: number }) => api.post<ProductDetail>(`/products/${i.id}/duplicate`, i.sizeSetId ? { sizeSetId: i.sizeSetId } : undefined),
  invalidates: () => listKeys,
  success: () => 'Copy created as a draft (photos are not copied)',
});

export type BulkProductAction = 'publish' | 'hide' | 'draft' | 'feature' | 'unfeature' | 'setCategory';
const BULK_TEXT: Record<BulkProductAction, string> = { publish: 'published', hide: 'hidden', draft: 'moved to draft', feature: 'featured', unfeature: 'unfeatured', setCategory: 'moved' };
export const bulkProducts = defineAction({
  id: 'products.bulk',
  area: 'products',
  level: 'edit',
  describe: (i: { ids: number[]; action: BulkProductAction }) => `${i.ids.length} products ${BULK_TEXT[i.action]}`,
  run: (i: { ids: number[]; action: BulkProductAction; categoryId?: number }) => api.post<{ updated: number }>('/products/bulk', i),
  // the switches in the list change status and featured, so an open product page must refetch too
  invalidates: (i) => [...listKeys, ...i.ids.map((id) => qk.products.detail(id))],
  success: (o, i) => `${o.updated} ${o.updated === 1 ? 'product' : 'products'} ${BULK_TEXT[i.action]}`,
});

export const uploadPhotos = defineAction({
  id: 'products.uploadPhotos',
  area: 'products',
  level: 'edit',
  describe: (i: { id: number; files: File[] }) => `Upload ${i.files.length} photos`,
  run: (i: { id: number; files: File[]; colourId?: number | null; kind?: 'product' | 'lifestyle' }) => {
    const f = new FormData();
    for (const file of i.files) f.append('files', file);
    if (i.colourId) f.append('colourId', String(i.colourId));
    // worn by a model (audit P3.13); a product shot is the API's default
    if (i.kind === 'lifestyle') f.append('kind', 'lifestyle');
    return api.upload<ProductDetail>('POST', `/products/${i.id}/photos`, f);
  },
  invalidates: () => [productLists],
  success: (_o, i) => `${i.files.length} ${i.files.length === 1 ? 'photo' : 'photos'} uploaded`,
});

export const reorderPhotos = defineAction({
  id: 'products.reorderPhotos',
  area: 'products',
  level: 'edit',
  describe: () => 'Reorder photos',
  run: (i: { id: number; ids: number[] }) => api.put<ProductDetail>(`/products/${i.id}/photos/order`, { ids: i.ids }),
  invalidates: () => [productLists],
  success: false,
});

export const updatePhoto = defineAction({
  id: 'products.updatePhoto',
  area: 'products',
  level: 'edit',
  describe: (i: { photoId: number }) => `Edit photo #${i.photoId}`,
  run: (i: { id: number; photoId: number; isCover?: true; colourId?: number | null; kind?: 'product' | 'lifestyle' }) =>
    api.patch<ProductDetail>(`/products/${i.id}/photos/${i.photoId}`, { isCover: i.isCover, colourId: i.colourId, kind: i.kind }),
  invalidates: () => [productLists],
  success: false,
});

export const deletePhoto = defineAction({
  id: 'products.deletePhoto',
  area: 'products',
  level: 'edit',
  confirm: 'destructive',
  describe: (i: { photoId: number }) => `Delete photo #${i.photoId}`,
  run: (i: { id: number; photoId: number }) => api.del<ProductDetail>(`/products/${i.id}/photos/${i.photoId}`),
  invalidates: () => [productLists],
  success: () => 'Photo deleted',
});
