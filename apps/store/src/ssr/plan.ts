import { qs } from '../data/api.ts';
import { listFiltersFromUrl, listQuery } from '../data/queries.ts';

/**
 * The data a page shows first, as (query key, API path) pairs. The server fetches these
 * paths and draws the page with them; the browser puts the same answers under the same keys,
 * so the app starts from exactly what the server drew. Pages not listed here are not drawn
 * on the server (checkout, order tracking, info pages): the app draws them as before.
 */
export type Seed = { key: readonly unknown[]; path: string; shape?: 'pages' | 'items' };

export function planFor(url: string): Seed[] | null {
  const u = new URL(url, 'http://store.local');
  const path = u.pathname.replace(/\/+$/, '') || '/';
  const config: Seed = { key: ['config'], path: '/store/config' };
  const list = (q: ReturnType<typeof listQuery>): Seed => ({ key: ['products', q], path: `/products${qs(q)}`, shape: 'pages' });

  if (path === '/') return [config, { key: ['home'], path: '/store/home' }, list(listQuery({ sort: 'newest', limit: 10 }))];
  if (path === '/shop' || path === '/sale' || /^\/c\/[^/]+$/.test(path)) return [config, list(listQuery(listFiltersFromUrl(path, u.searchParams)))];
  const product = /^\/products\/([^/]+)$/.exec(path);
  if (product) {
    const slug = decodeURIComponent(product[1]!);
    return [config, { key: ['product', slug], path: `/products/${encodeURIComponent(slug)}` }];
  }
  if (path === '/search') {
    const q = (u.searchParams.get('q') ?? '').trim();
    return q.length >= 2 ? [config, { key: ['search', q, 48], path: `/search${qs({ q, limit: 48 })}`, shape: 'items' }] : [config];
  }
  return null;
}

/**
 * An API answer in the form the app keeps it: lists are infinite queries (pages), search
 * keeps only its items (see data/queries.ts).
 */
export function cached(seed: Seed, answer: unknown): unknown {
  if (seed.shape === 'pages') return { pages: [answer], pageParams: [null] };
  if (seed.shape === 'items') return (answer as { items: unknown[] }).items;
  return answer;
}

/** What the server writes into the page for the browser: each query key with its data, ready for the cache. */
export type SeedData = Array<{ key: readonly unknown[]; data: unknown }>;
