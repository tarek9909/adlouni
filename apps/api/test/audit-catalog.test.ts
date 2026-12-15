/**
 * Audit phase 3 (dashboard: products and catalogue), P2.14 and P9: no-colour stock, size sets,
 * covers and worn photos, category parents, deleting catalogue items, old product addresses.
 */
import { sql } from 'kysely';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { fixNoColourRows } from '../src/services/no-colour.ts';
import { login, makeArea, makeProduct, newPhone, order, pngBuffer, resetDb, store, rootQuery, app, type Admin } from './helpers.ts';
import request from 'supertest';

let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

const H = { 'X-Requested-With': 'adlouni-admin' };
async function upload(productId: number, opts: { kind?: 'product' | 'lifestyle'; colourId?: number; count?: number } = {}) {
  const req = owner.agent.post(`/api/v1/admin/products/${productId}/photos`).set(H);
  if (opts.kind) req.field('kind', opts.kind);
  if (opts.colourId) req.field('colourId', String(opts.colourId));
  for (let i = 0; i < (opts.count ?? 1); i++) req.attach('files', await pngBuffer(400, 500), `p${i}.png`);
  const r = await req;
  expect(r.status).toBe(201);
  return r.body as { photos: { id: number; kind: string; colour_id: number | null; is_cover: boolean; sort_order: number }[] };
}

async function uncoloured(opts: { stock?: number } = {}) {
  const cat = (await owner.post('/categories', { name: `Cat ${Math.random().toString(36).slice(2, 7)}` })).body;
  const clothing = (await owner.get('/size-sets')).body.items.find((s: { name: string }) => s.name === 'Clothing');
  const sizeIds = clothing.sizes.slice(0, 3).map((s: { id: number }) => s.id) as number[];
  const r = await owner.post('/products', { title: 'Plain Tee', categoryId: cat.id, sizeSetId: clothing.id, priceCents: 2500, status: 'published', sizeIds, uncolouredStock: sizeIds.map((sizeId) => ({ sizeId, onHand: opts.stock ?? 4 })) });
  expect(r.status).toBe(201);
  return { product: r.body, cat, clothing, sizeIds };
}

describe('P3.3 no-colour stock', () => {
  it('the first colour added to an uncoloured product takes its stock; no "No colour" row is left', async () => {
    const { product, sizeIds } = await uncoloured({ stock: 4 });
    expect(product.stock.every((s: { colour_id: number | null }) => s.colour_id === null)).toBe(true);
    const r = await owner.post(`/products/${product.id}/colours`, { name: 'Navy', hex: '#1F2A44' });
    expect(r.status).toBe(201);
    expect(r.body.movedStock).toEqual({ colour: 'Navy', pieces: 12 });
    expect(r.body.stock).toHaveLength(3);
    const navy = r.body.colours[0].id;
    expect(r.body.stock.every((s: { colour_id: number | null; on_hand: number }) => s.colour_id === navy && s.on_hand === 4)).toBe(true);
    expect(sizeIds).toHaveLength(3);
    // the store shows no uncoloured availability any more
    const live = (await store().get(`/api/v1/products/${r.body.slug}`)).body;
    expect(live.availability.every((a: { colourId: number | null }) => a.colourId === navy)).toBe(true);
  });

  it('a second colour starts at 0 and moves nothing; stock rows of an offered size are still created', async () => {
    const { product } = await uncoloured({ stock: 2 });
    await owner.post(`/products/${product.id}/colours`, { name: 'Navy', hex: '#1F2A44' }).expect(201);
    const two = await owner.post(`/products/${product.id}/colours`, { name: 'Sand', hex: '#D8C9B0' });
    expect(two.body.movedStock.pieces).toBe(0);
    expect(two.body.stock).toHaveLength(6);
    expect(two.body.stock.some((s: { colour_id: number | null }) => s.colour_id === null)).toBe(false);
    // changing the offered sizes does not bring no-colour rows back while colours exist
    const sizes = two.body.sizes.slice(0, 2).map((s: { id: number }) => s.id);
    const re = await owner.put(`/products/${product.id}/sizes`, { sizeIds: sizes });
    expect(re.status).toBe(409); // Navy still holds stock in the removed size
    await owner.put(`/products/${product.id}/stock`, { items: two.body.stock.filter((s: { size_id: number }) => s.size_id === two.body.sizes[2].id).map((s: { colour_id: number; size_id: number }) => ({ colourId: s.colour_id, sizeId: s.size_id, set: 0 })) }).expect(200);
    const ok = await owner.put(`/products/${product.id}/sizes`, { sizeIds: sizes });
    expect(ok.status).toBe(200);
    expect(ok.body.stock.some((s: { colour_id: number | null }) => s.colour_id === null)).toBe(false);
  });

  it('removing the last colour brings the no-colour rows back, and stock can still be saved (P3.5)', async () => {
    const p = await makeProduct({ colours: ['Sand'], stock: 0 });
    const r = await owner.del(`/products/${p.productId}/colours/${p.colours[0]!.id}`);
    expect(r.status).toBe(200);
    expect(r.body.colours).toHaveLength(0);
    expect(r.body.stock).toHaveLength(3);
    expect(r.body.stock.every((s: { colour_id: number | null }) => s.colour_id === null)).toBe(true);
    const save = await owner.put(`/products/${p.productId}/stock`, { items: [{ colourId: null, sizeId: p.sizes[0]!.id, set: 5 }] });
    expect(save.status).toBe(200);
    expect(save.body.stock.find((s: { size_id: number }) => s.size_id === p.sizes[0]!.id).on_hand).toBe(5);
  });

  it('a product that has colours never gets quick add on "no colour", even with a leftover no-colour row', async () => {
    const p = await makeProduct({ colours: ['Black', 'Navy'], stock: 0 });
    await rootQuery('UPDATE stock SET on_hand = 3 WHERE product_id = ? AND colour_id = ? AND size_id = ?', [p.productId, p.colours[1]!.id, p.sizes[0]!.id]);
    await rootQuery('INSERT INTO stock (product_id, colour_id, size_id, on_hand) VALUES (?, NULL, ?, 9)', [p.productId, p.sizes[1]!.id]);
    const { default: cache } = await import('../src/lib/cache.ts').then((m) => ({ default: m.cache }));
    cache.clear();
    const card = (await store().get('/api/v1/products')).body.items[0];
    expect(card.quick.colourId).toBe(p.colours[1]!.id);
    expect(card.quick.colour).toBe('Navy');
  });

  it('the clean-up script lists leftover rows with stock and deletes only the empty ones (dry run first)', async () => {
    const p = await makeProduct({ colours: ['Black'], stock: 0 });
    await rootQuery('INSERT INTO stock (product_id, colour_id, size_id, on_hand) VALUES (?, NULL, ?, 0), (?, NULL, ?, 6)', [p.productId, p.sizes[0]!.id, p.productId, p.sizes[1]!.id]);
    const dry = await fixNoColourRows(false);
    expect(dry.applied).toBe(false);
    expect(dry.empty).toHaveLength(1);
    expect(dry.withStock).toMatchObject([{ productId: p.productId, onHand: 6 }]);
    expect(await db.selectFrom('stock').select('id').where('product_id', '=', p.productId).where('colour_id', 'is', null).execute()).toHaveLength(2);
    const done = await fixNoColourRows(true);
    expect(done.empty).toHaveLength(1);
    const left = await db.selectFrom('stock').select(['on_hand']).where('product_id', '=', p.productId).where('colour_id', 'is', null).execute();
    expect(left).toEqual([{ on_hand: 6 }]);
    // safe to run twice
    expect((await fixNoColourRows(true)).empty).toHaveLength(0);
  });
});

describe('P3.4 size set changes', () => {
  it('is allowed while no stock is above 0 and no order uses the product: all sizes of the new set are offered', async () => {
    const { product } = await uncoloured({ stock: 0 });
    expect(product.size_set_lock).toBeNull();
    const shoes = (await owner.post('/size-sets', { name: 'Shoes', sizes: ['40', '41'] })).body;
    const r = await owner.patch(`/products/${product.id}`, { sizeSetId: shoes.id }, `W/"${Date.parse(product.updated_at)}"`);
    expect(r.status).toBe(200);
    expect(r.body.size_set_id).toBe(shoes.id);
    expect(r.body.sizes.map((s: { label: string }) => s.label)).toEqual(['40', '41']);
    expect(r.body.stock).toHaveLength(2);
  });

  it('is refused with the reason while stock exists, and after the product was ordered', async () => {
    const { product } = await uncoloured({ stock: 3 });
    expect(product.size_set_lock).toBe('stock');
    const shoes = (await owner.post('/size-sets', { name: 'Shoes', sizes: ['40'] })).body;
    expect((await owner.patch(`/products/${product.id}`, { sizeSetId: shoes.id })).body.error.code).toBe('stock_exists');

    const p = await makeProduct({ stock: 0 });
    await owner.put(`/products/${p.productId}/stock`, { items: [{ colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, set: 1 }] }).expect(200);
    await order({ phone: newPhone(), areaId: await makeArea(), items: [{ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 1 }] }).expect(201);
    await owner.put(`/products/${p.productId}/stock`, { items: [{ colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, set: 0 }] }).catch(() => undefined);
    await rootQuery('UPDATE stock SET on_hand = 0, reserved = 0 WHERE product_id = ?', [p.productId]);
    const detail = (await owner.get(`/products/${p.productId}`)).body;
    expect(detail.size_set_lock).toBe('orders');
    const r = await owner.patch(`/products/${p.productId}`, { sizeSetId: shoes.id });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('size_set_ordered');
    expect(r.body.error.message).toMatch(/Duplicate/);
  });

  it('duplicate can use another size set', async () => {
    const p = await makeProduct({ stock: 2 });
    const shoes = (await owner.post('/size-sets', { name: 'Shoes', sizes: ['40', '41'] })).body;
    const r = await owner.post(`/products/${p.productId}/duplicate`, { sizeSetId: shoes.id });
    expect(r.status).toBe(201);
    expect(r.body.size_set_id).toBe(shoes.id);
    expect(r.body.sizes.map((s: { label: string }) => s.label)).toEqual(['40', '41']);
    expect(r.body.stock).toHaveLength(2); // one colour x two sizes, all at 0
    expect(r.body.stock.every((s: { on_hand: number }) => s.on_hand === 0)).toBe(true);
    // without a size set the copy keeps the original's
    const same = await owner.post(`/products/${p.productId}/duplicate`, {});
    expect(same.body.sizes).toHaveLength(3);
  });
});

describe('P3.13 worn photos', () => {
  it('the cover must be a product shot; an uploaded worn photo never becomes the cover', async () => {
    const p = await makeProduct({ colours: ['Black', 'Navy'] });
    const first = await upload(p.productId, { kind: 'lifestyle', colourId: p.colours[0]!.id });
    expect(first.photos[0]!.is_cover).toBe(false);
    const withShot = await upload(p.productId, { colourId: p.colours[0]!.id });
    const shot = withShot.photos.find((x) => x.kind === 'product')!;
    expect(shot.is_cover).toBe(true);
    const worn = withShot.photos.find((x) => x.kind === 'lifestyle')!;
    const refused = await owner.patch(`/products/${p.productId}/photos/${worn.id}`, { isCover: true });
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('cover_not_product_shot');
    // marking the cover itself as worn passes the cover to the next product shot
    const second = await upload(p.productId, { colourId: p.colours[1]!.id });
    const shot2 = second.photos.filter((x) => x.kind === 'product').find((x) => x.id !== shot.id)!;
    const r = await owner.patch(`/products/${p.productId}/photos/${shot.id}`, { kind: 'lifestyle' });
    expect(r.status).toBe(200);
    expect(r.body.photos.find((x: { id: number }) => x.id === shot.id).is_cover).toBe(false);
    expect(r.body.photos.find((x: { id: number }) => x.id === shot2.id).is_cover).toBe(true);
    // deleting the cover hands it to a product shot too, never to a worn photo
    const del = await owner.del(`/products/${p.productId}/photos/${shot2.id}`);
    expect(del.body.photos.filter((x: { is_cover: boolean }) => x.is_cover)).toHaveLength(0);
    const again = await upload(p.productId, {});
    expect(again.photos.find((x) => x.kind === 'product')!.is_cover).toBe(true);
  });

  it('the card shows a product shot as its photo and hovers on a worn photo of the same colour first', async () => {
    const p = await makeProduct({ colours: ['Black', 'Navy'] });
    await upload(p.productId, { colourId: p.colours[0]!.id });
    const navyWorn = await upload(p.productId, { kind: 'lifestyle', colourId: p.colours[1]!.id });
    const blackWorn = await upload(p.productId, { kind: 'lifestyle', colourId: p.colours[0]!.id });
    const prod = (await store().get(`/api/v1/products/${p.slug}`)).body;
    const blackWornUrl = prod.photos.find((x: { id: number }) => x.id === blackWorn.photos.find((y) => y.colour_id === p.colours[0]!.id && y.kind === 'lifestyle')!.id).urls.small;
    const navyWornUrl = prod.photos.find((x: { id: number }) => x.id === navyWorn.photos.find((y) => y.colour_id === p.colours[1]!.id)!.id).urls.small;
    const card = (await store().get('/api/v1/products')).body.items[0];
    expect(card.hoverIsLifestyle).toBe(true);
    expect(card.hoverImage.small).toBe(blackWornUrl);
    expect(card.hoverImage.small).not.toBe(navyWornUrl);
  });

  it('a product with only worn photos still has a card photo', async () => {
    const p = await makeProduct({ colours: ['Black'] });
    await upload(p.productId, { kind: 'lifestyle', colourId: p.colours[0]!.id });
    await store().get('/api/v1/products').expect(200);
    const card = (await store().get('/api/v1/products')).body.items[0];
    expect(card.image).not.toBeNull();
  });
});

describe('P2.14 quick add carries the colour photo', () => {
  it('quick.image is the photo of the colour quick add picks', async () => {
    const p = await makeProduct({ colours: ['Black', 'Navy'], stock: 0 });
    const a = await upload(p.productId, { colourId: p.colours[0]!.id });
    const both = await upload(p.productId, { colourId: p.colours[1]!.id });
    const navyPhoto = both.photos.find((x) => x.colour_id === p.colours[1]!.id)!;
    expect(a.photos[0]!.is_cover).toBe(true); // the card shows Black ...
    // ... which is sold out, so quick add falls to Navy and must carry Navy's photo
    await owner.put(`/products/${p.productId}/stock`, { items: [{ colourId: p.colours[1]!.id, sizeId: p.sizes[0]!.id, set: 2 }] }).expect(200);
    const prod = (await store().get(`/api/v1/products/${p.slug}`)).body;
    const navyUrls = prod.photos.find((x: { id: number }) => x.id === navyPhoto.id).urls;
    const card = (await store().get('/api/v1/products')).body.items[0];
    expect(card.quick.colour).toBe('Navy');
    expect(card.quick.image).toEqual(navyUrls);
    expect(card.image).not.toEqual(navyUrls);
  });
});

describe('P3.12 category parents', () => {
  it('refuses cycles, a third level, a missing parent and a parent that has a parent', async () => {
    const top = (await owner.post('/categories', { name: 'Men' })).body;
    const other = (await owner.post('/categories', { name: 'Women' })).body;
    const kid = (await owner.post('/categories', { name: 'Shirts', parentId: top.id })).body;
    expect(kid.parent_id).toBe(top.id);
    // a third level
    const third = await owner.post('/categories', { name: 'Linen', parentId: kid.id });
    expect(third.status).toBe(422);
    expect(third.body.error.code).toBe('parent_not_top_level');
    // a category with children cannot go under another one
    const withKids = await owner.patch(`/categories/${top.id}`, { parentId: other.id });
    expect(withKids.status).toBe(422);
    expect(withKids.body.error.code).toBe('category_has_children');
    // a cycle: the parent becomes the child's child
    const cycle = await owner.patch(`/categories/${top.id}`, { parentId: kid.id });
    expect(cycle.status).toBe(422);
    expect((await owner.patch(`/categories/${top.id}`, { parentId: top.id })).status).toBe(409);
    expect((await owner.patch(`/categories/${kid.id}`, { parentId: 999999 })).body.error.code).toBe('parent_not_found');
    expect((await owner.post('/categories', { name: 'Ghost', parentId: 999999 })).body.error.code).toBe('parent_not_found');
    // valid moves still work
    expect((await owner.patch(`/categories/${kid.id}`, { parentId: other.id })).status).toBe(200);
    expect((await owner.patch(`/categories/${kid.id}`, { parentId: null })).status).toBe(200);
  });
});

describe('P9.1 deleting catalogue items', () => {
  it('categories: refused with products, sub-categories or promotions; otherwise deleted and logged', async () => {
    const p = await makeProduct({ category: 'Hats' });
    const used = await owner.del(`/categories/${p.categoryId}`);
    expect(used.status).toBe(409);
    expect(used.body.error.code).toBe('category_in_use');
    expect(used.body.error.message).toMatch(/1 product is in “Hats”/);

    const top = (await owner.post('/categories', { name: 'Outer' })).body;
    const kid = (await owner.post('/categories', { name: 'Coats', parentId: top.id })).body;
    expect((await owner.del(`/categories/${top.id}`)).body.error.code).toBe('category_has_children');

    const promo = await owner.post('/promotions', { name: 'Coat sale', kind: 'percent', value: 10, target: 'categories', startsAt: new Date(Date.now() - 1000), categoryIds: [kid.id] });
    expect(promo.status).toBe(201);
    const aimed = await owner.del(`/categories/${kid.id}`);
    expect(aimed.status).toBe(409);
    expect(aimed.body.error.message).toMatch(/promotion/);
    await rootQuery('DELETE FROM promotion_categories WHERE category_id = ?', [kid.id]);

    await owner.del(`/categories/${kid.id}`).expect(204);
    await owner.del(`/categories/${top.id}`).expect(204);
    expect((await owner.get('/categories')).body.items.map((c: { id: number }) => c.id)).toEqual([p.categoryId]);
    expect((await owner.del(`/categories/${kid.id}`)).status).toBe(404);
    const log = await db.selectFrom('activity_log').select(['entity', 'action', 'entity_id']).where('entity', '=', 'category').where('action', '=', 'delete').orderBy('id').execute();
    expect(log.map((l) => l.entity_id)).toEqual([kid.id, top.id]);
  });

  it('size sets: refused while a product uses them; otherwise deleted with their sizes', async () => {
    const p = await makeProduct();
    expect((await owner.del(`/size-sets/${p.sizes[0] ? (await db.selectFrom('sizes').select('size_set_id').where('id', '=', p.sizes[0].id).executeTakeFirstOrThrow()).size_set_id : 0}`)).body.error.code).toBe('size_set_in_use');
    const shoes = (await owner.post('/size-sets', { name: 'Shoes', sizes: ['40', '41'] })).body;
    await owner.del(`/size-sets/${shoes.id}`).expect(204);
    expect((await owner.get('/size-sets')).body.items.map((s: { name: string }) => s.name)).not.toContain('Shoes');
    expect(await db.selectFrom('sizes').select('id').where('size_set_id', '=', shoes.id).execute()).toEqual([]);
    expect((await owner.del(`/size-sets/${shoes.id}`)).status).toBe(404);
    expect((await db.selectFrom('activity_log').select('id').where('entity', '=', 'size_set').where('action', '=', 'delete').execute())).toHaveLength(1);
  });

  it('sizes: refused when a product offers them, an order used them or stock is kept; the last size stays', async () => {
    const p = await makeProduct();
    const setId = (await db.selectFrom('sizes').select('size_set_id').where('id', '=', p.sizes[0]!.id).executeTakeFirstOrThrow()).size_set_id;
    const offered = await owner.del(`/size-sets/${setId}/sizes/${p.sizes[0]!.id}`);
    expect(offered.status).toBe(409);
    expect(offered.body.error.code).toBe('size_in_use');
    // a size nobody offers can go
    const xl = (await owner.get('/size-sets')).body.items.find((s: { id: number }) => s.id === setId).sizes.find((s: { label: string }) => s.label === 'XL');
    const gone = await owner.del(`/size-sets/${setId}/sizes/${xl.id}`);
    expect(gone.status).toBe(200);
    expect(gone.body.sizes.map((s: { id: number }) => s.id)).not.toContain(xl.id);
    // an order line that names it
    const l = (await owner.get('/size-sets')).body.items.find((s: { id: number }) => s.id === setId).sizes.find((s: { label: string }) => s.label === 'XXL');
    if (l) {
      const q = await makeProduct({ title: 'Ordered Tee', sizes: ['XXL'], stock: 2 });
      await order({ phone: newPhone(), areaId: await makeArea(), items: [{ productId: q.productId, colourId: q.colours[0]!.id, sizeId: l.id, qty: 1 }] }).expect(201);
      await rootQuery('DELETE FROM stock WHERE size_id = ?', [l.id]);
      await rootQuery('DELETE FROM product_sizes WHERE size_id = ?', [l.id]);
      const ord = await owner.del(`/size-sets/${setId}/sizes/${l.id}`);
      expect(ord.status).toBe(409);
      expect(ord.body.error.message).toMatch(/order line/);
    }
    // the only size left in a set
    const one = (await owner.post('/size-sets', { name: 'One', sizes: ['A'] })).body;
    expect((await owner.del(`/size-sets/${one.id}/sizes/${one.sizes[0].id}`)).body.error.code).toBe('last_size');
    expect((await owner.del(`/size-sets/${one.id}/sizes/999999`)).status).toBe(404);
    expect((await owner.del(`/size-sets/999999/sizes/1`)).status).toBe(404);
  });

  it('size charts: refused while a product shows them; otherwise deleted', async () => {
    const chart = (await owner.get('/size-charts')).body.items[0];
    const p = await makeProduct();
    await rootQuery('UPDATE products SET size_chart_id = ?, size_guide_on = 1 WHERE id = ?', [chart.id, p.productId]);
    const r = await owner.del(`/size-charts/${chart.id}`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('size_chart_in_use');
    await rootQuery('UPDATE products SET size_chart_id = NULL, size_guide_on = 0 WHERE id = ?', [p.productId]);
    await owner.del(`/size-charts/${chart.id}`).expect(204);
    expect((await owner.get('/size-charts')).body.items.map((c: { id: number }) => c.id)).not.toContain(chart.id);
    expect((await owner.del(`/size-charts/${chart.id}`)).status).toBe(404);
  });
});

describe('P9.2 old product addresses keep working', () => {
  it('a renamed product answers its old address with the product (JSON) and a 301 (page)', async () => {
    const p = await makeProduct({ title: 'Linen Shirt' });
    const old = p.slug;
    const renamed = await owner.patch(`/products/${p.productId}`, { title: 'Summer Linen Shirt' });
    const now = renamed.body.slug;
    expect(now).toBe('summer-linen-shirt');
    const json = await store().get(`/api/v1/products/${old}`);
    expect(json.status).toBe(200);
    expect(json.body.slug).toBe(now);
    const page = await request(app).get(`/products/${old}?utm=wa`);
    expect(page.status).toBe(301);
    expect(page.headers.location).toBe(`/products/${now}?utm=wa`);
    expect((await request(app).get(`/products/${now}`)).status).toBe(200);
    // a chain of renames still lands on the latest address
    await owner.patch(`/products/${p.productId}`, { title: 'Linen Overshirt' }).expect(200);
    expect((await request(app).get(`/products/${old}`)).headers.location).toBe('/products/linen-overshirt');
    expect((await request(app).get('/products/summer-linen-shirt')).headers.location).toBe('/products/linen-overshirt');
    // unknown addresses are still 404
    expect((await request(app).get('/products/never-existed')).status).toBe(404);
    expect((await store().get('/api/v1/products/never-existed')).status).toBe(404);
  });

  it('does not redirect to a product that is hidden or a draft; a new product cannot take an old address; renaming back works', async () => {
    const p = await makeProduct({ title: 'Wool Scarf' });
    await owner.patch(`/products/${p.productId}`, { title: 'Wool Scarf Long' }).expect(200);
    await owner.patch(`/products/${p.productId}`, { status: 'hidden' }).expect(200);
    expect((await request(app).get('/products/wool-scarf')).status).toBe(404);
    expect((await store().get('/api/v1/products/wool-scarf')).status).toBe(404);
    await owner.patch(`/products/${p.productId}`, { status: 'published' }).expect(200);
    // another product asking for the retired address gets a different one
    const cat = (await owner.get('/categories')).body.items[0];
    const set = (await owner.get('/size-sets')).body.items[0];
    const other = await owner.post('/products', { title: 'Wool Scarf', categoryId: cat.id, sizeSetId: set.id, priceCents: 1000 });
    expect(other.body.slug).toBe('wool-scarf-2');
    expect((await request(app).get('/products/wool-scarf')).headers.location).toBe('/products/wool-scarf-long');
    // going back to the old address takes it back: it stops being a redirect and the page shows the product
    const back = await owner.patch(`/products/${p.productId}`, { slug: 'wool-scarf' });
    expect(back.body.slug).toBe('wool-scarf');
    expect((await request(app).get('/products/wool-scarf')).status).toBe(200);
    const rows = await sql<{ slug: string }>`SELECT slug FROM product_slugs WHERE product_id = ${p.productId}`.execute(db);
    expect(rows.rows.map((r) => r.slug)).toEqual(['wool-scarf-long']);
  });
});
