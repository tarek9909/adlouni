/**
 * The store's in-memory cache must never show wrong stock, prices, promotions, codes or order
 * state (perf/GOAL.md, "Cache rules"). Each test warms the cache, makes one write through the
 * real route, and checks the very next store read already shows the change.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { cache } from '../src/lib/cache.ts';
import { login, makeArea, makeProduct, newPhone, order, resetDb, store, type Admin } from './helpers.ts';

let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

const page = async (slug: string) => (await store().get(`/api/v1/products/${slug}`).expect(200)).body;
const list = async () => (await store().get('/api/v1/products?limit=48').expect(200)).body.items as Array<{ slug: string; priceCents: number }>;
const sizeList = async (sizeId: number) => (await store().get(`/api/v1/products?sizes=${sizeId}`).expect(200)).body.items as Array<{ slug: string }>;

async function placed(stock: number, qty = 1) {
  const p = await makeProduct({ stock, sizes: ['S'] }); // low-stock threshold is 3
  const areaId = await makeArea();
  const line = { productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty };
  const r = await order({ phone: newPhone(), areaId, items: [line] });
  expect(r.status).toBe(201);
  const o = (await owner.get(`/orders?q=${r.body.number}`).expect(200)).body.items[0];
  return { p, line, areaId, orderId: o.id as number, number: r.body.number as string, token: r.body.trackingToken as string };
}

describe('stock', () => {
  it('a manual stock change shows at once', async () => {
    const p = await makeProduct({ stock: 10, sizes: ['S'] });
    expect((await page(p.slug)).availability[0]).toMatchObject({ inStock: true, left: null });
    await owner.put(`/products/${p.productId}/stock`, { items: [{ colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, set: 0 }] }).expect(200);
    expect((await page(p.slug)).availability[0]).toMatchObject({ inStock: false });
    expect((await sizeList(p.sizes[0]!.id)).map((x) => x.slug)).not.toContain(p.slug);
  });

  it('cancelling an order that took the last unit puts the size back on sale at once', async () => {
    const x = await placed(1);
    expect((await page(x.p.slug)).availability[0].inStock).toBe(false);
    await owner.post(`/orders/${x.orderId}/status`, { to: 'cancelled', reason: 'Customer asked' }).expect(200);
    expect((await page(x.p.slug)).availability[0]).toMatchObject({ inStock: true, left: 1 });
    expect((await sizeList(x.p.sizes[0]!.id)).map((s) => s.slug)).toContain(x.p.slug);
  });

  it('a refused delivery puts the units back at once', async () => {
    const x = await placed(1);
    await owner.post(`/orders/${x.orderId}/status`, { to: 'confirmed' }).expect(200);
    await owner.post(`/orders/${x.orderId}/status`, { to: 'shipped' }).expect(200);
    expect((await page(x.p.slug)).availability[0].inStock).toBe(false);
    await owner.post(`/orders/${x.orderId}/status`, { to: 'refused', reason: 'Not home' }).expect(200);
    expect((await page(x.p.slug)).availability[0]).toMatchObject({ inStock: true, left: 1 });
  });

  it('a return with restock puts the unit back at once', async () => {
    const x = await placed(1);
    for (const to of ['confirmed', 'shipped', 'delivered']) await owner.post(`/orders/${x.orderId}/status`, { to }).expect(200);
    expect((await page(x.p.slug)).availability[0].inStock).toBe(false);
    const item = (await owner.get(`/orders/${x.orderId}`).expect(200)).body.items[0];
    const r = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: item.id, qty: 1, restock: true }] });
    expect(r.status).toBeLessThan(300);
    expect((await page(x.p.slug)).availability[0]).toMatchObject({ inStock: true, left: 1 });
  });

  it('editing an order to take more units shows at once', async () => {
    const x = await placed(4); // 3 left after the order: "only 3 left"
    expect((await page(x.p.slug)).availability[0]).toMatchObject({ left: 3 });
    await owner.patch(`/orders/${x.orderId}`, { items: [{ ...x.line, qty: 4 }] }).expect(200);
    expect((await page(x.p.slug)).availability[0]).toMatchObject({ inStock: false });
  });

  it('confirming, shipping and delivering leave available stock alone, and the shown numbers stay right', async () => {
    const x = await placed(5); // 4 left: not shown
    const before = (await page(x.p.slug)).availability[0];
    for (const to of ['confirmed', 'shipped', 'delivered']) {
      await owner.post(`/orders/${x.orderId}/status`, { to }).expect(200);
      expect((await page(x.p.slug)).availability[0]).toEqual(before);
    }
    // and the cache really is the database's answer: a cold read gives the same
    cache.clear();
    expect((await page(x.p.slug)).availability[0]).toEqual(before);
  });
});

describe('price and visibility', () => {
  it('a price change shows on the product page and the list at once', async () => {
    const p = await makeProduct({ priceCents: 4000 });
    expect((await page(p.slug)).priceCents).toBe(4000);
    expect((await list()).find((x) => x.slug === p.slug)?.priceCents).toBe(4000);
    await owner.patch(`/products/${p.productId}`, { priceCents: 3500 }).expect(200);
    expect((await page(p.slug)).priceCents).toBe(3500);
    expect((await list()).find((x) => x.slug === p.slug)?.priceCents).toBe(3500);
  });

  it('hiding a product removes it at once', async () => {
    const p = await makeProduct();
    expect((await list()).map((x) => x.slug)).toContain(p.slug);
    await owner.post('/products/bulk', { ids: [p.productId], action: 'hide' }).expect(200);
    expect((await list()).map((x) => x.slug)).not.toContain(p.slug);
    expect((await store().get(`/api/v1/products/${p.slug}`)).status).toBe(404);
  });
});

describe('promotions', () => {
  it('starting, pausing, resuming, editing and ending a promotion show at once', async () => {
    const p = await makeProduct({ priceCents: 4000 });
    expect((await page(p.slug)).priceCents).toBe(4000);
    const pr = (await owner.post('/promotions', { name: 'Now', kind: 'percent', value: 25, target: 'products', productIds: [p.productId], startsAt: new Date(Date.now() - 1000) }).expect(201)).body;
    expect((await page(p.slug)).priceCents).toBe(3000);
    await owner.post(`/promotions/${pr.id}/pause`).expect(200);
    expect((await page(p.slug)).priceCents).toBe(4000);
    await owner.post(`/promotions/${pr.id}/resume`).expect(200);
    expect((await page(p.slug)).priceCents).toBe(3000);
    await owner.patch(`/promotions/${pr.id}`, { value: 50 }).expect(200);
    expect((await page(p.slug)).priceCents).toBe(2000);
    expect((await list()).find((x) => x.slug === p.slug)?.priceCents).toBe(2000);
    await owner.post(`/promotions/${pr.id}/end`).expect(200);
    expect((await page(p.slug)).priceCents).toBe(4000);
  });
});

describe('codes', () => {
  it('a disabled code is refused by the very next quote', async () => {
    const p = await makeProduct({ priceCents: 4000 });
    const areaId = await makeArea();
    const c = (await owner.post('/codes', { code: 'FRESH-10', kind: 'percent', value: 10 }).expect(201)).body;
    const items = [{ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 1 }];
    expect((await store().post('/api/v1/cart/quote').send({ items, areaId, code: 'FRESH-10' }).expect(200)).body.code.status).toBe('applied');
    await owner.patch(`/codes/${c.id}`, { status: 'disabled' }).expect(200);
    expect((await store().post('/api/v1/cart/quote').send({ items, areaId, code: 'FRESH-10' }).expect(200)).body.code.status).toBe('rejected');
  });
});

describe('order state', () => {
  it('the tracking page shows a status change at once and is never cached', async () => {
    const x = await placed(5);
    const first = await store().get(`/api/v1/orders/track/${x.token}`).expect(200);
    expect(first.body.status).toBe('new');
    expect(first.headers['cache-control']).toBe('no-store');
    await owner.post(`/orders/${x.orderId}/status`, { to: 'confirmed' }).expect(200);
    expect((await store().get(`/api/v1/orders/track/${x.token}`).expect(200)).body.status).toBe('confirmed');
  });
});
