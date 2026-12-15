import { keepPreviousData, useInfiniteQuery, useQuery, type QueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api } from './api.ts';
import type { CartLine } from './cart.ts';
import type { Card, Home, Product, Quote, StoreConfig, Tracking } from './types.ts';

/** Fresh times (plan section 3): config 5 min, lists 60 s, product 30 s. */
export const useConfig = () => useQuery({ queryKey: ['config'], queryFn: ({ signal }) => api.get<StoreConfig>('/store/config', undefined, signal), staleTime: 5 * 60_000 });
export const useHome = () => useQuery({ queryKey: ['home'], queryFn: ({ signal }) => api.get<Home>('/store/home', undefined, signal), staleTime: 60_000 });

export interface ListFilters {
  category?: string;
  sale?: boolean;
  sizes?: string;
  colours?: string;
  minPrice?: number;
  maxPrice?: number;
  sort?: string;
  /** only pieces with at least one size in stock */
  inStock?: boolean;
  limit?: number;
}

/** The API query for a product list. src/early.js (served as /early.js) builds the same one (store.test.ts checks they match). */
export const listQuery = (f: ListFilters) => ({ category: f.category, sale: f.sale ? '1' : undefined, sizes: f.sizes, colours: f.colours, minPrice: f.minPrice, maxPrice: f.maxPrice, sort: f.sort, inStock: f.inStock ? '1' : undefined, limit: f.limit ?? 24 });

/** The filters a list page's address asks for: /sale and /c/:slug with ?sizes, colours, min, max, sale, stock, sort. */
export function listFiltersFromUrl(pathname: string, params: URLSearchParams): ListFilters {
  const m = /^\/c\/([^/]+)\/?$/.exec(pathname);
  const csv = (k: string) => (params.get(k) ?? '').split(',').filter(Boolean).join(',') || undefined;
  const toCents = (s: string | null) => (s && Number(s) >= 0 ? Math.round(Number(s) * 100) : undefined);
  return {
    category: m ? decodeURIComponent(m[1]!) : undefined,
    sale: pathname === '/sale' || params.get('sale') === '1',
    sizes: csv('sizes'),
    colours: csv('colours'),
    minPrice: toCents(params.get('min')),
    maxPrice: toCents(params.get('max')),
    sort: params.get('sort') ?? 'newest',
    inStock: params.get('stock') === '1',
  };
}

export function useProductList(f: ListFilters, enabled = true) {
  const query = listQuery(f);
  const q = useInfiniteQuery({
    queryKey: ['products', query],
    queryFn: ({ pageParam, signal }) => api.get<{ items: Card[]; nextCursor: string | null }>('/products', { ...query, cursor: pageParam ?? undefined }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    enabled,
  });
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.items), [q.data]);
  return { ...q, items };
}

const productQuery = (slug: string) => ({
  queryKey: ['product', slug],
  queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Product>(`/products/${encodeURIComponent(slug)}`, undefined, signal),
  staleTime: 30_000,
});
export const useProduct = (slug: string) => useQuery(productQuery(slug));
/** Warm the product page while the shopper hovers or sees the card, so it opens instantly. */
export const prefetchProduct = (qc: QueryClient, slug: string) => qc.prefetchQuery(productQuery(slug));

export const useSearch = (q: string, limit = 24) =>
  useQuery<Card[]>({
    queryKey: ['search', q, limit],
    queryFn: ({ signal }) => api.get<{ items: Card[] }>('/search', { q, limit }, signal).then((r) => r.items),
    enabled: q.trim().length >= 2,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

export const usePage = (slug: string) =>
  useQuery({ queryKey: ['page', slug], queryFn: ({ signal }) => api.get<{ slug: string; title: string; body_markdown: string }>(`/pages/${encodeURIComponent(slug)}`, undefined, signal), staleTime: 5 * 60_000, retry: false });

export const useTracking = (token: string) =>
  useQuery({ queryKey: ['track', token], queryFn: ({ signal }) => api.get<Tracking>(`/orders/track/${token}`, undefined, signal), refetchInterval: 60_000, retry: false });

/** Server quote for the cart: the only source of prices, savings and totals. */
export function useQuote(lines: CartLine[], opts: { areaId?: number; code?: string; phone?: string; enabled?: boolean } = {}) {
  const items = lines.map((l) => ({ productId: l.productId, colourId: l.colourId, sizeId: l.sizeId, qty: l.qty }));
  return useQuery({
    queryKey: ['quote', items, opts.areaId ?? null, opts.code ?? '', opts.phone ?? ''],
    queryFn: () => api.post<Quote>('/cart/quote', { items, areaId: opts.areaId, code: opts.code || undefined, phone: opts.phone || undefined }),
    enabled: items.length > 0 && opts.enabled !== false,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  });
}
