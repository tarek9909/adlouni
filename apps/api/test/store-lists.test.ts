import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { cache } from '../src/lib/cache.ts';
import { makeProduct, resetDb, store } from './helpers.ts';

beforeEach(resetDb);

const list = async (q = '') => (await store().get(`/api/v1/products${q ? `?${q}` : ''}`).expect(200)).body;

describe('list: sort, total and facets (P8.6, P8.10)', () => {
  it('an unknown or empty sort falls back to newest instead of failing the list', async () => {
    await makeProduct({ title: 'Old one', priceCents: 1000 });
    await makeProduct({ title: 'New one', priceCents: 9000 });
    const newest = (await list('sort=newest')).items.map((x: { title: string }) => x.title);
    for (const bad of ['popular', '', 'PRICE_ASC']) {
      const r = await store().get(`/api/v1/products?sort=${bad}`);
      expect(r.status, `sort=${bad}`).toBe(200);
      expect(r.body.items.map((x: { title: string }) => x.title)).toEqual(newest);
    }
  });

  it('returns the total and the sizes and colours present in the filtered list', async () => {
    const a = await makeProduct({ title: 'Facet A', category: 'Hoodies', colours: ['Sand'], sizes: ['S', 'M'], stock: 3 });
    const b = await makeProduct({ title: 'Facet B', category: 'Hoodies', colours: ['Black', 'Navy'], sizes: ['L'], stock: 3 });
    await makeProduct({ title: 'Facet C', category: 'Jackets', colours: ['Olive'], sizes: ['S', 'M', 'L'], stock: 3 });
    const id = (p: { sizes: Array<{ id: number; label: string }> }, label: string) => p.sizes.find((s) => s.label === label)!.id;

    const all = await list('limit=1');
    expect(all.total).toBe(3);
    expect(all.items).toHaveLength(1);
    expect(all.facets.colours).toEqual(['Black', 'Navy', 'Olive', 'Sand']);
    expect(all.facets.sizes).toHaveLength(3);

    // only the hoodies: Olive and the jacket's sizes are not offered... L and S/M come from the two hoodies
    const hoodies = await list('category=hoodies');
    expect(hoodies.total).toBe(2);
    expect(hoodies.facets.colours).toEqual(['Black', 'Navy', 'Sand']);
    expect(hoodies.facets.sizes.sort()).toEqual([id(a, 'S'), id(a, 'M'), id(b, 'L')].sort());

    // choosing a size narrows the total, but the other sizes stay on offer (so a second one can be added)
    const onlyL = await list(`category=hoodies&sizes=${id(b, 'L')}`);
    expect(onlyL.total).toBe(1);
    expect(onlyL.facets.sizes).toHaveLength(3);
    // a price filter narrows the options too
    const cheap = await list('maxPrice=100');
    expect(cheap.total).toBe(0);
    expect(cheap.facets).toEqual({ sizes: [], colours: [] });
    // later pages carry no repeat of the totals
    const first = await list('limit=1');
    const second = await list(`limit=1&cursor=${encodeURIComponent(first.nextCursor)}`);
    expect(second).not.toHaveProperty('total');
    expect(second).not.toHaveProperty('facets');
  });

  it('a size with no stock is not a facet; an unknown category has no pieces', async () => {
    const p = await makeProduct({ title: 'Sold S', sizes: ['S', 'M'], stock: 0 });
    await db.updateTable('stock').set({ on_hand: 4 }).where('product_id', '=', p.productId).where('size_id', '=', p.sizes[1]!.id).execute();
    cache.clear();
    const r = await list();
    expect(r.facets.sizes).toEqual([p.sizes[1]!.id]);
    const none = await list('category=nope');
    expect(none).toMatchObject({ items: [], total: 0, facets: { sizes: [], colours: [] } });
  });
});

describe('config categories: cover and counts (P7.9)', () => {
  it('give a piece photo for the menu and the piece count including sub-categories', async () => {
    const p = await makeProduct({ title: 'Parent piece', category: 'Shirts' });
    const child = await db.insertInto('categories').values({ name: 'Linen', slug: 'linen', parent_id: p.categoryId }).executeTakeFirstOrThrow();
    const kid = await makeProduct({ title: 'Child piece', category: 'Linen' });
    await db.updateTable('products').set({ category_id: Number(child.insertId) }).where('id', '=', kid.productId).execute();
    await db.insertInto('photos').values({ product_id: p.productId, storage_key: 'products/shirt.jpg', width: 800, height: 1000, kind: 'product', is_cover: 1 }).execute();
    cache.clear();
    const cats = (await store().get('/api/v1/store/config').expect(200)).body.categories as Array<{ slug: string; product_count: number; cover: { small: string } | null; image: unknown }>;
    const shirts = cats.find((c) => c.slug === 'shirts')!;
    expect(shirts.product_count).toBe(2);
    expect(shirts.cover?.small).toContain('shirt');
    expect(shirts.image).toBeNull();
    expect(cats.find((c) => c.slug === 'linen')!.product_count).toBe(1);
    expect(cats.find((c) => c.slug === 'linen')!.cover).toBeNull();
  });
});

describe('product page: nearest visible category (P8.6)', () => {
  it('a hidden sub-category gives its visible parent; none visible gives null', async () => {
    const p = await makeProduct({ title: 'Crumb piece', category: 'Coats' });
    const sub = await db.insertInto('categories').values({ name: 'Wool', slug: 'wool', parent_id: p.categoryId, is_visible: 0 }).executeTakeFirstOrThrow();
    await db.updateTable('products').set({ category_id: Number(sub.insertId) }).where('id', '=', p.productId).execute();
    cache.clear();
    const body = (await store().get(`/api/v1/products/${p.slug}`).expect(200)).body;
    expect(body.category).toEqual({ name: 'Coats', slug: 'coats' });
    await db.updateTable('categories').set({ is_visible: 0 }).where('id', '=', p.categoryId).execute();
    cache.clear();
    expect((await store().get(`/api/v1/products/${p.slug}`).expect(200)).body.category).toBeNull();
    await db.updateTable('categories').set({ is_visible: 1 }).where('id', 'in', [p.categoryId, Number(sub.insertId)]).execute();
    cache.clear();
    expect((await store().get(`/api/v1/products/${p.slug}`).expect(200)).body.category).toEqual({ name: 'Wool', slug: 'wool' });
  });
});

describe('store pages: slashes and unknown addresses (P8.5, P8.8)', () => {
  it('a trailing slash redirects (301) to the one address, keeping the query', async () => {
    const r = await store().get('/sale/?sort=price_asc');
    expect(r.status).toBe(301);
    expect(r.headers.location).toBe('/sale?sort=price_asc');
    const c = await store().get('/c/jackets///');
    expect(c.status).toBe(301);
    expect(c.headers.location).toBe('/c/jackets');
    // never to another site
    expect((await store().get('//evil.example//')).headers.location).toBe('/evil.example');
  });

  it('an unknown address answers 404, the pages the store has answer 200', async () => {
    expect((await store().get('/no-such-page')).status).toBe(404);
    expect((await store().get('/cart')).status).toBe(404);
    for (const ok of ['/', '/search', '/checkout', '/order/abcdefghijklmnopqrstuvwx', '/sale', '/about']) expect((await store().get(ok)).status, ok).toBe(200);
  });
});
