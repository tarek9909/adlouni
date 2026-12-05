import { existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { login, makeArea, makeProduct, newPhone, order, pngBuffer, resetDb, store, type Admin } from './helpers.ts';

let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

async function setup() {
  const cat = (await owner.post('/categories', { name: 'Hoodies' })).body;
  const sets = (await owner.get('/size-sets')).body.items;
  const clothing = sets.find((s: { name: string }) => s.name === 'Clothing');
  return { cat, clothing, sizeIds: clothing.sizes.slice(0, 3).map((s: { id: number }) => s.id) as number[] };
}

describe('catalogue set-up', () => {
  it('creates size sets, refuses duplicate sizes, adds and reorders sizes', async () => {
    const r = await owner.post('/size-sets', { name: 'Shoes', sizes: ['38', '39', '40'] });
    expect(r.status).toBe(201);
    expect(r.body.sizes.map((s: { label: string }) => s.label)).toEqual(['38', '39', '40']);
    expect((await owner.post('/size-sets', { name: 'Bad', sizes: ['S', 's'] })).body.error.code).toBe('duplicate_size');
    const added = await owner.post(`/size-sets/${r.body.id}/sizes`, { label: '41' });
    expect(added.body.sizes).toHaveLength(4);
    expect((await owner.post(`/size-sets/${r.body.id}/sizes`, { label: '41' })).body.error.code).toBe('duplicate_size');
    const ids = added.body.sizes.map((s: { id: number }) => s.id).reverse();
    const re = await owner.put(`/size-sets/${r.body.id}/order`, { ids });
    expect(re.body.sizes.map((s: { label: string }) => s.label)).toEqual(['41', '40', '39', '38']);
  });

  it('categories get unique addresses and lists show product counts', async () => {
    await owner.post('/categories', { name: 'T-Shirts' }).expect(201);
    expect((await owner.post('/categories', { name: 't shirts', slug: 'T-Shirts' })).body.error.code).toBe('slug_taken');
    await makeProduct({ category: 'T-Shirts' });
    const list = (await owner.get('/categories')).body.items;
    expect(list.find((c: { slug: string }) => c.slug === 't-shirts').product_count).toBe(1);
  });
});

describe('product editor', () => {
  it('creates a product with sizes, colours and a zero stock grid', async () => {
    const { cat, clothing, sizeIds } = await setup();
    const r = await owner.post('/products', {
      title: 'Relaxed Cotton Hoodie',
      categoryId: cat.id,
      sizeSetId: clothing.id,
      priceCents: 4000,
      status: 'published',
      sizeIds,
      colours: [{ name: 'Sand', hex: '#D8C9B0' }, { name: 'Black', hex: '#1A1A1A' }],
    });
    expect(r.status).toBe(201);
    expect(r.body.slug).toBe('relaxed-cotton-hoodie');
    expect(r.body.stock).toHaveLength(6);
    expect(r.body.stock.every((s: { on_hand: number }) => s.on_hand === 0)).toBe(true);
    expect(r.body.published_at).toBeTruthy();
    expect(r.body.search_text).toMatch(/Hoodies.*Sand.*Black|Hoodies.*Black.*Sand/);
    const again = await owner.post('/products', { title: 'Relaxed Cotton Hoodie', categoryId: cat.id, sizeSetId: clothing.id, priceCents: 4000 });
    expect(again.body.slug).toBe('relaxed-cotton-hoodie-2');
    const renamed = await owner.patch(`/products/${again.body.id}`, { title: 'Summer Linen Shirt' });
    expect(renamed.body.slug).toBe('summer-linen-shirt');
    const taken = await owner.patch(`/products/${again.body.id}`, { title: 'Relaxed Cotton Hoodie' });
    expect(taken.body.slug).toBe('relaxed-cotton-hoodie-2');
  });

  it('needs a chart for the optional size guide and refuses sizes from another set', async () => {
    const { cat, clothing, sizeIds } = await setup();
    expect((await owner.post('/products', { title: 'X', categoryId: cat.id, sizeSetId: clothing.id, priceCents: 100, sizeGuideOn: true })).body.error.code).toBe('size_chart_required');
    const chart = (await owner.get('/size-charts')).body.items[0];
    expect((await owner.post('/products', { title: 'Y', categoryId: cat.id, sizeSetId: clothing.id, priceCents: 100, sizeGuideOn: true, sizeChartId: chart.id })).status).toBe(201);
    const shoes = (await owner.post('/size-sets', { name: 'Shoes', sizes: ['40'] })).body;
    expect((await owner.post('/products', { title: 'Z', categoryId: cat.id, sizeSetId: shoes.id, priceCents: 100, sizeIds })).body.error.code).toBe('bad_sizes');
  });

  it('saves the stock grid, adds deliveries, and refuses going below what orders hold', async () => {
    const p = await makeProduct({ stock: 0 });
    const c = p.colours[0]!.id;
    const [s1, s2] = p.sizes.map((s) => s.id);
    let r = await owner.put(`/products/${p.productId}/stock`, { items: [{ colourId: c, sizeId: s1, set: 5 }, { colourId: c, sizeId: s2, set: 2 }] });
    expect(r.status).toBe(200);
    r = await owner.put(`/products/${p.productId}/stock`, { items: [{ colourId: c, sizeId: s1, add: 3 }] });
    expect(r.body.stock.find((x: { size_id: number }) => x.size_id === s1).on_hand).toBe(8);
    const areaId = await makeArea();
    await order({ phone: newPhone(), areaId, items: [{ productId: p.productId, colourId: c, sizeId: s1!, qty: 4 }] }).expect(201);
    const below = await owner.put(`/products/${p.productId}/stock`, { items: [{ colourId: c, sizeId: s1, set: 3 }] });
    expect(below.status).toBe(409);
    expect(below.body.error).toMatchObject({ code: 'below_reserved', details: { reserved: 4 } });
    expect((await owner.put(`/products/${p.productId}/stock`, { items: [{ colourId: 999, sizeId: s1, set: 1 }] })).body.error.code).toBe('bad_variant');
  });

  it('refuses removing a size or colour that still has stock or reservations', async () => {
    const p = await makeProduct({ stock: 2 });
    const keep = [p.sizes[0]!.id];
    expect((await owner.put(`/products/${p.productId}/sizes`, { sizeIds: keep })).body.error.code).toBe('stock_exists');
    const areaId = await makeArea();
    await order({ phone: newPhone(), areaId, items: [{ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 1 }] }).expect(201);
    expect((await owner.del(`/products/${p.productId}/colours/${p.colours[0]!.id}`)).body.error.code).toBe('stock_reserved');
  });

  it('adds a colour and creates its stock rows for every offered size', async () => {
    const p = await makeProduct({ stock: 1 });
    const r = await owner.post(`/products/${p.productId}/colours`, { name: 'Olive', hex: '#6B6F4E' });
    expect(r.status).toBe(201);
    expect(r.body.stock).toHaveLength(6);
    expect((await owner.post(`/products/${p.productId}/colours`, { name: 'olive', hex: '#6B6F4E' })).body.error.code).toBe('duplicate_colour');
  });

  it('renames a colour; an edit with nothing in it is a 400, not a server error (regression)', async () => {
    const p = await makeProduct({ colours: ['Sand'] });
    const c = p.colours[0]!.id;
    const r = await owner.patch(`/products/${p.productId}/colours/${c}`, { name: 'Stone', hex: '#BBB4A8' });
    expect(r.status).toBe(200);
    expect(r.body.colours[0]).toMatchObject({ name: 'Stone', hex: '#BBB4A8' });
    const empty = await owner.patch(`/products/${p.productId}/colours/${c}`, {});
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('bad_request');
    expect((await owner.patch(`/products/${p.productId}/colours/999999`, { name: 'X' })).status).toBe(404);
  });

  it('protects edits with ETags: a second editor with an old version gets 412', async () => {
    const p = await makeProduct();
    const a = await owner.get(`/products/${p.productId}`);
    const etag = a.headers.etag!;
    expect((await owner.patch(`/products/${p.productId}`, { priceCents: 4500 }, etag)).status).toBe(200);
    const late = await owner.patch(`/products/${p.productId}`, { title: 'Overwrite' }, etag);
    expect(late.status).toBe(412);
    expect((await db.selectFrom('products').select('title').where('id', '=', p.productId).executeTakeFirstOrThrow()).title).toBe(p.title);
  });

  it('duplicates as a draft and runs bulk actions', async () => {
    const p = await makeProduct();
    const d = await owner.post(`/products/${p.productId}/duplicate`);
    expect(d.status).toBe(201);
    expect(d.body).toMatchObject({ status: 'draft', is_featured: false });
    expect(d.body.title).toMatch(/\(copy\)$/);
    expect(d.body.stock.every((s: { on_hand: number }) => s.on_hand === 0)).toBe(true);
    const b = await owner.post('/products/bulk', { ids: [p.productId, d.body.id], action: 'feature' });
    expect(b.body.updated).toBe(2);
    await owner.post('/products/bulk', { ids: [d.body.id], action: 'publish' }).expect(200);
    const pub = await db.selectFrom('products').select(['status', 'published_at']).where('id', '=', d.body.id).executeTakeFirstOrThrow();
    expect(pub.status).toBe('published');
    expect(pub.published_at).toBeTruthy();
  });

  it('lists with filters, stock totals and keyset paging without repeats', async () => {
    for (let i = 0; i < 7; i++) await makeProduct({ stock: i });
    const seen = new Set<number>();
    let cursor: string | null = null;
    do {
      const r = await owner.get(`/products?limit=3${cursor ? `&cursor=${cursor}` : ''}`);
      for (const it of r.body.items) {
        expect(seen.has(it.id)).toBe(false);
        seen.add(it.id);
      }
      cursor = r.body.nextCursor;
    } while (cursor);
    expect(seen.size).toBe(7);
    const low = await owner.get('/products?lowStock=true');
    expect(low.body.items.length).toBe(4); // stock 0..3 at or under the threshold of 3
    expect(low.body.items[0].stock_on_hand).toBeUndefined(); // figures only on request
  });

  it('adds per-product stock figures on request, over offered sizes only', async () => {
    const p = await makeProduct({ stock: 2, colours: ['Sand', 'Black'], sizes: ['S', 'M', 'L'] });
    const [sand, black] = p.colours;
    const [s, m, l] = p.sizes;
    await db.updateTable('stock').set({ on_hand: 9 }).where('product_id', '=', p.productId).where('colour_id', '=', black!.id).execute();
    await db.updateTable('stock').set({ on_hand: 0 }).where('product_id', '=', p.productId).where('colour_id', '=', sand!.id).where('size_id', '=', s!.id).execute();
    await db.updateTable('stock').set({ reserved: 4 }).where('product_id', '=', p.productId).where('colour_id', '=', black!.id).where('size_id', '=', m!.id).execute();
    // a size no longer offered keeps a row in stock; it must not count
    await db.deleteFrom('product_sizes').where('product_id', '=', p.productId).where('size_id', '=', l!.id).execute();
    const r = await owner.get('/products?stats=true');
    const it = r.body.items.find((i: { id: number }) => i.id === p.productId);
    // offered cells: Sand S 0, Sand M 2, Black S 9, Black M 9 held 4 -> available 5
    expect(it).toMatchObject({ stock_on_hand: 20, stock_reserved: 4, variant_count: 4, variants_out: 1, variants_low: 1, colour_count: 2, size_count: 2 });
  });
});

describe('photos', () => {
  it('re-encodes uploads to three WebP sizes, sets a cover, reorders and deletes files', async () => {
    const p = await makeProduct();
    const png = await pngBuffer(2000, 2500);
    const r = await owner.agent
      .post(`/api/v1/admin/products/${p.productId}/photos`)
      .set('X-Requested-With', 'adlouni-admin')
      .attach('files', png, 'a.png')
      .attach('files', await pngBuffer(600, 600), 'b.png');
    expect(r.status).toBe(201);
    expect(r.body.photos).toHaveLength(2);
    const [first, second] = r.body.photos;
    expect(first.is_cover).toBe(true);
    expect(first.width).toBe(1600);
    const dir = process.env.MEDIA_DIR!;
    for (const w of [400, 800, 1600]) expect(existsSync(join(dir, `${first.storage_key}-${w}.webp`))).toBe(true);
    const meta = await sharp(join(dir, `${first.storage_key}-800.webp`)).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 800 });
    expect(meta.exif).toBeUndefined();
    const re = await owner.put(`/products/${p.productId}/photos/order`, { ids: [second.id, first.id] });
    expect(re.body.photos[0].id).toBe(second.id);
    await owner.patch(`/products/${p.productId}/photos/${second.id}`, { isCover: true }).expect(200);
    const del = await owner.del(`/products/${p.productId}/photos/${second.id}`);
    expect(del.body.photos).toHaveLength(1);
    expect(del.body.photos[0].is_cover).toBe(true); // cover moved to the remaining photo
    expect(existsSync(join(dir, `${second.storage_key}-400.webp`))).toBe(false);
  });

  it('refuses files that are not images', async () => {
    const p = await makeProduct();
    const r = await owner.agent
      .post(`/api/v1/admin/products/${p.productId}/photos`)
      .set('X-Requested-With', 'adlouni-admin')
      .attach('files', Buffer.from('not an image'), 'x.png');
    expect(r.status).toBe(400);
  });
});

describe('cache invalidation', () => {
  it('a price change shows on the store immediately', async () => {
    const p = await makeProduct({ priceCents: 4000 });
    expect((await store().get(`/api/v1/products/${p.slug}`)).body.priceCents).toBe(4000);
    await owner.patch(`/products/${p.productId}`, { priceCents: 3500 }).expect(200);
    expect((await store().get(`/api/v1/products/${p.slug}`)).body.priceCents).toBe(3500);
  });
});
