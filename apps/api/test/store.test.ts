import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { login, makeArea, makeProduct, newPhone, order, resetDb, store } from './helpers.ts';

beforeEach(resetDb);

describe('product lists', () => {
  it('pages through every product exactly once in each sort order (keyset paging)', async () => {
    for (let i = 0; i < 11; i++) await makeProduct({ priceCents: 1000 + (i % 4) * 500 }); // repeated prices test the id tie-break
    for (const sort of ['newest', 'price_asc', 'price_desc']) {
      const seen: number[] = [];
      let cursor: string | null = null;
      do {
        const r = await store().get(`/api/v1/products?sort=${sort}&limit=4${cursor ? `&cursor=${cursor}` : ''}`);
        expect(r.status).toBe(200);
        seen.push(...r.body.items.map((x: { id: number }) => x.id));
        cursor = r.body.nextCursor;
      } while (cursor);
      expect(new Set(seen).size).toBe(11);
      expect(seen).toHaveLength(11);
    }
    const asc = (await store().get('/api/v1/products?sort=price_asc&limit=48')).body.items.map((x: { priceCents: number }) => x.priceCents);
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
  });

  it('filters by category, size in stock, colour, price and sale', async () => {
    const a = await makeProduct({ category: 'Hoodies', colours: ['Sand'], stock: 5, priceCents: 4000 });
    const b = await makeProduct({ category: 'Jackets', colours: ['Black'], stock: 0, priceCents: 9000 });
    const ids = async (q: string) => (await store().get(`/api/v1/products?${q}`)).body.items.map((x: { id: number }) => x.id).sort();
    expect(await ids('category=hoodies')).toEqual([a.productId]);
    expect(await ids(`sizes=${a.sizes[0]!.id}`)).toEqual([a.productId]); // b has no stock in that size
    expect(await ids('colours=Black')).toEqual([b.productId]);
    expect(await ids('minPrice=5000')).toEqual([b.productId]);
    expect(await ids('sale=1')).toEqual([]);
    await db.insertInto('promotions').values({ name: 'p', kind: 'percent', value: 10, target: 'products', starts_at: new Date(Date.now() - 1000) }).execute();
    const pr = await db.selectFrom('promotions').select('id').executeTakeFirstOrThrow();
    await db.insertInto('promotion_products').values({ promotion_id: pr.id, product_id: b.productId }).execute();
    const owner = await login();
    await owner.post(`/promotions/${pr.id}/resume`).expect(200); // any admin change clears the cache
    expect(await ids('sale=1')).toEqual([b.productId]);
    const card = (await store().get('/api/v1/products?sale=1')).body.items[0];
    expect(card).toMatchObject({ priceCents: 8100, originalPriceCents: 9000, badge: '-10%', soldOut: true });
  });

  it('hides drafts and hidden products everywhere', async () => {
    const d = await makeProduct({ status: 'draft' });
    expect((await store().get('/api/v1/products')).body.items).toHaveLength(0);
    expect((await store().get(`/api/v1/products/${d.slug}`)).status).toBe(404);
  });
});

describe('product page', () => {
  it('shows sizes, colours, availability with low-stock counts, and the size guide only when on', async () => {
    const p = await makeProduct({ stock: 2, colours: ['Sand', 'Black'] });
    const r = await store().get(`/api/v1/products/${p.slug}`);
    expect(r.status).toBe(200);
    expect(r.body.sizes).toHaveLength(3);
    expect(r.body.colours).toHaveLength(2);
    expect(r.body.availability).toHaveLength(6);
    expect(r.body.availability[0]).toMatchObject({ inStock: true, left: 2 });
    expect(r.body.sizeGuide).toBeNull();
    const chart = await db.selectFrom('size_charts').select('id').executeTakeFirstOrThrow();
    const owner = await login();
    await owner.patch(`/products/${p.productId}`, { sizeGuideOn: true, sizeChartId: chart.id }).expect(200);
    expect((await store().get(`/api/v1/products/${p.slug}`)).body.sizeGuide.name).toBe('Hoodies and sweatshirts');
  });

  it('marks a product sold out once its last unit is ordered', async () => {
    const p = await makeProduct({ stock: 1, sizes: ['M'] });
    const areaId = await makeArea();
    expect((await store().get('/api/v1/products')).body.items[0].soldOut).toBe(false);
    await order({ phone: newPhone(), areaId, items: [{ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 1 }] }).expect(201);
    expect((await store().get('/api/v1/products')).body.items[0].soldOut).toBe(true);
  });
});

describe('search, home, config, pages', () => {
  it('finds products by words in title, category and colour, with prefixes', async () => {
    await makeProduct({ title: 'Relaxed Cotton Hoodie', category: 'Hoodies', colours: ['Sand'] });
    await makeProduct({ title: 'Boxy Tee', category: 'T-shirts', colours: ['Black'] });
    const titles = async (q: string) => (await store().get(`/api/v1/search?q=${encodeURIComponent(q)}`)).body.items.map((x: { title: string }) => x.title);
    expect(await titles('hoodie')).toEqual(['Relaxed Cotton Hoodie']);
    expect(await titles('black tee')).toEqual(['Boxy Tee']);
    expect(await titles('relax')).toEqual(['Relaxed Cotton Hoodie']); // prefix
    expect(await titles('+++')).toEqual([]);
  });

  it('serves config, home and information pages', async () => {
    await makeArea('Downtown', 400);
    await makeProduct({ title: 'Featured One' });
    await db.updateTable('products').set({ is_featured: 1 }).execute();
    const cfg = await store().get('/api/v1/store/config');
    expect(cfg.body.deliveryAreas).toEqual([expect.objectContaining({ name: 'Downtown', fee_cents: 400 })]);
    // the header's Shop menu shows category photos (null when a category has none)
    expect(cfg.body.categories.length).toBeGreaterThan(0);
    for (const c of cfg.body.categories) expect(c).toHaveProperty('image');
    const home = await store().get('/api/v1/store/home');
    expect(home.body.featured.map((f: { title: string }) => f.title)).toEqual(['Featured One']);
    expect((await store().get('/api/v1/pages/delivery')).body.title).toBe('Delivery');
  });
});

describe('price sort and filter while a promotion runs', () => {
  it('sort, filter and paging follow the price shoppers see', async () => {
    const owner = await login();
    const a = await makeProduct({ title: 'Sort A', priceCents: 3000 });
    const b = await makeProduct({ title: 'Sort B', priceCents: 5000 }); // 50% off: shown $25
    const c = await makeProduct({ title: 'Sort C', priceCents: 4000 });
    await owner.post('/promotions', { name: 'Half B', kind: 'percent', value: 50, target: 'products', productIds: [b.productId], startsAt: new Date(Date.now() - 1000) }).expect(201);
    // the header shows Sale while an item promotion runs
    expect((await store().get('/api/v1/store/config').expect(200)).body.saleOn).toBe(true);
    const shown = async (q: string) => ((await store().get(`/api/v1/products?${q}`).expect(200)).body.items as Array<{ title: string; priceCents: number }>).filter((x) => x.title.startsWith('Sort '));
    expect((await shown('sort=price_asc')).map((x) => x.title)).toEqual(['Sort B', 'Sort A', 'Sort C']);
    expect((await shown('sort=price_desc')).map((x) => x.title)).toEqual(['Sort C', 'Sort A', 'Sort B']);
    expect((await shown('sort=price_asc&maxPrice=2600')).map((x) => x.title)).toEqual(['Sort B']);
    // paging one at a time visits each product once, in order
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const r: { body: { items: Array<{ title: string }>; nextCursor: string | null } } = await store().get(`/api/v1/products?sort=price_asc&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`).expect(200);
      seen.push(...r.body.items.map((x) => x.title));
      cursor = r.body.nextCursor;
    } while (cursor);
    expect(seen.filter((t) => t.startsWith('Sort '))).toEqual(['Sort B', 'Sort A', 'Sort C']);
    void a;
    void c;
  });
});

describe('SEO for the single-page store', () => {
  it('writes title, preview tags and Product JSON-LD into the HTML', async () => {
    const p = await makeProduct({ title: 'Relaxed Cotton Hoodie', priceCents: 4000 });
    // the store's product address (/products/:slug); the old /p/ form was never a store page
    const r = await store().get(`/products/${p.slug}`);
    expect(r.status).toBe(200);
    expect(r.text).toContain('<title>Relaxed Cotton Hoodie · $40.00 · Adlouni</title>');
    expect(r.text).toContain('og:title');
    expect(r.text).toContain('"@type":"Product"');
    expect(r.text).toContain('"availability":"https://schema.org/InStock"');
    expect(r.text).toContain(`<link rel="canonical" href="http://store.test/products/${p.slug}">`);
    expect((await store().get('/products/does-not-exist')).status).toBe(404);
    const sm = await store().get('/sitemap.xml');
    expect(sm.text).toContain(`/products/${p.slug}`);
    expect(sm.text).not.toContain('/p/');
    expect((await store().get('/robots.txt')).text).toContain('Disallow: /checkout');
  });

  it('preloads the first data each page asks for, and the home page hero', async () => {
    const p = await makeProduct({ title: 'Preload Tee' });
    const product = await store().get(`/products/${p.slug}`).expect(200);
    expect(product.text).toContain('<link rel="preload" as="fetch" href="/api/v1/store/config" crossorigin="anonymous">');
    expect(product.text).toContain(`<link rel="preload" as="fetch" href="/api/v1/products/${p.slug}" crossorigin="anonymous">`);
    const home = await store().get('/').expect(200);
    expect(home.text).toContain('href="/api/v1/store/home"');
    // New arrivals left the home page, so its list is no longer fetched early
    expect(home.text).not.toContain('sort=newest');
    expect((await store().get('/pages/delivery').expect(200)).text).toContain('href="/api/v1/pages/delivery"');
  });

  it('without a store server build, pages arrive undrawn and are still compressed', async () => {
    const plain = await store().get('/').set('Accept-Encoding', 'identity');
    expect(plain.text).toContain('<div id="root"></div>');
    expect(plain.text).not.toContain('data-ssr');
    const gz = await store().get('/').set('Accept-Encoding', 'gzip');
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(gz.headers.vary).toMatch(/Accept-Encoding/);
  });

  it('escapes HTML in product titles', async () => {
    const p = await makeProduct({ title: 'Bad <script>x</script> hoodie' });
    const r = await store().get(`/products/${p.slug}`);
    expect(r.text).not.toContain('<script>x</script>');
    expect(r.text).toContain('&lt;script&gt;');
  });
});
