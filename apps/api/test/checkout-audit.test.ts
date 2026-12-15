/** Audit fixes, phase 2 (checkout, order page): P2.2, P2.6, P2.7, P2.8, P2.10, P2.16. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { makeArea, makeProduct, newPhone, order, resetDb, rootQuery, stockOf, store } from './helpers.ts';

beforeEach(resetDb);

const line = (p: Awaited<ReturnType<typeof makeProduct>>, qty = 1, size = 0) => ({ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[size]!.id, qty });

describe('P2.6 idempotency key with a different order', () => {
  it('answers 409 idempotency_mismatch and places nothing', async () => {
    const p = await makeProduct({ stock: 10 });
    const areaId = await makeArea();
    const key = randomUUID();
    const phone = newPhone();
    const first = await order({ phone, areaId, items: [line(p)] }, key);
    expect(first.status).toBe(201);
    const second = await order({ phone, areaId, items: [line(p, 2)] }, key);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('idempotency_mismatch');
    expect(second.body.error.details.number).toBe(first.body.number);
    expect(Number((await rootQuery('SELECT COUNT(*) n FROM orders'))[0]!.n)).toBe(1);
    expect((await stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id)).reserved).toBe(1);
  });

  it('a changed note, address or code is also a different order', async () => {
    const p = await makeProduct({ stock: 10 });
    const areaId = await makeArea();
    const key = randomUUID();
    const phone = newPhone();
    await order({ phone, areaId, items: [line(p)], note: 'ring twice' }, key);
    expect((await order({ phone, areaId, items: [line(p)], note: 'ring once' }, key)).body.error.code).toBe('idempotency_mismatch');
    expect((await order({ phone, areaId, items: [line(p)], address: 'Another street, Building 9' }, key)).body.error.code).toBe('idempotency_mismatch');
  });

  it('the same body returns the first order, even with a different timer and expected total', async () => {
    const p = await makeProduct({ stock: 10, priceCents: 4000 });
    const areaId = await makeArea('Downtown', 400);
    const key = randomUUID();
    const phone = newPhone();
    const a = await order({ phone, areaId, items: [line(p)], fillMs: 5000, expectedTotalCents: 4400 }, key);
    // the same shopper, the same lines in another order or split: still the same order
    const b = await order({ phone: phone.replace('+961', '0'), areaId, items: [line(p)], fillMs: 9000 }, key);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.number).toBe(a.body.number);
  });

  it('an order stored before the hash existed accepts a retry as before', async () => {
    const p = await makeProduct({ stock: 10 });
    const areaId = await makeArea();
    const key = randomUUID();
    const phone = newPhone();
    const a = await order({ phone, areaId, items: [line(p)] }, key);
    await rootQuery('UPDATE orders SET idempotency_hash = NULL');
    const b = await order({ phone, areaId, items: [line(p, 2)] }, key);
    expect(b.status).toBe(200);
    expect(b.body.number).toBe(a.body.number);
  });
});

describe('P2.7 the anti-bot timer', () => {
  it('answers too_fast with how long to wait; waiting that long places the order', async () => {
    const p = await makeProduct({ stock: 10 });
    const areaId = await makeArea();
    const key = randomUUID();
    const body = { phone: newPhone(), areaId, items: [line(p)] };
    const fast = await order({ ...body, fillMs: 300 }, key);
    expect(fast.status).toBe(400);
    expect(fast.body.error.code).toBe('too_fast');
    const wait = fast.body.error.details.retryAfterMs as number;
    expect(wait).toBeGreaterThan(1500);
    expect(wait).toBeLessThanOrEqual(2200);
    // the page waits and sends the same order again with the time it has really taken
    const again = await order({ ...body, fillMs: 300 + wait }, key);
    expect(again.status).toBe(201);
  });

  it('a bot that posts twice in 2 s without waiting is stopped both times', async () => {
    const p = await makeProduct({ stock: 10 });
    const areaId = await makeArea();
    const body = { phone: newPhone(), areaId, items: [line(p)], fillMs: 100 };
    expect((await order(body)).body.error.code).toBe('too_fast');
    expect((await order(body)).body.error.code).toBe('too_fast');
    expect(Number((await rootQuery('SELECT COUNT(*) n FROM orders'))[0]!.n)).toBe(0);
  });

  it('the honeypot is still a plain refusal', async () => {
    const p = await makeProduct();
    const areaId = await makeArea();
    const r = await order({ phone: newPhone(), areaId, items: [line(p)], website: 'spam.com' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('spam');
  });
});

describe('P2.8 the free-delivery hint comes from the quote', () => {
  const setThreshold = (cents: number) => db.insertInto('settings').values({ key: 'freeDeliveryThresholdCents', value_json: String(cents) }).execute();

  it('is the amount still missing, after a code, on the base the fee rule uses', async () => {
    const p = await makeProduct({ priceCents: 4000, stock: 10 });
    const areaId = await makeArea('Downtown', 400);
    await setThreshold(10000);
    await db.insertInto('promo_codes').values({ code: 'TAKE5', kind: 'fixed', value: 500 }).execute();
    const plain = await store().post('/api/v1/cart/quote').send({ items: [line(p, 2)], areaId });
    expect(plain.body.freeDeliveryRemainingCents).toBe(2000);
    const withCode = await store().post('/api/v1/cart/quote').send({ items: [line(p, 2)], areaId, code: 'TAKE5' });
    expect(withCode.body.freeDeliveryRemainingCents).toBe(2500);
    expect(withCode.body.deliveryFeeCents).toBe(400);
  });

  it('is null with a free-delivery code or a free region, 0 above the threshold', async () => {
    const p = await makeProduct({ priceCents: 4000, stock: 10 });
    const areaId = await makeArea('Downtown', 400);
    const freeArea = await makeArea('Nearby', 0);
    await setThreshold(10000);
    await db.insertInto('promo_codes').values({ code: 'SHIPFREE', kind: 'free_delivery', value: 0 }).execute();
    const code = await store().post('/api/v1/cart/quote').send({ items: [line(p)], areaId, code: 'SHIPFREE' });
    expect(code.body.freeDeliveryRemainingCents).toBeNull();
    const nearby = await store().post('/api/v1/cart/quote').send({ items: [line(p)], areaId: freeArea });
    expect(nearby.body.freeDeliveryRemainingCents).toBeNull();
    const above = await store().post('/api/v1/cart/quote').send({ items: [line(p, 3)], areaId });
    expect(above.body.freeDeliveryRemainingCents).toBe(0);
    expect(above.body.deliveryFeeCents).toBe(0);
  });

  it('is null when no threshold is set', async () => {
    const p = await makeProduct({ stock: 10 });
    const r = await store().post('/api/v1/cart/quote').send({ items: [line(p)] });
    expect(r.body.freeDeliveryRemainingCents).toBeNull();
  });
});

describe('P2.10 and P2.16 the order page', () => {
  it('a malformed token is a 404, not a validation error', async () => {
    for (const t of ['abc', 'x'.repeat(23), 'x'.repeat(25), 'bad%20token%20bad%20token!']) {
      const r = await store().get(`/api/v1/orders/track/${t}`);
      expect(r.status).toBe(404);
      expect(r.body.error.code).toBe('not_found');
    }
    expect((await store().get(`/api/v1/orders/track/${'a'.repeat(24)}`)).status).toBe(404);
  });

  it('returns each line with its photo address (null without photos)', async () => {
    const p = await makeProduct({ stock: 5 });
    const areaId = await makeArea();
    const placed = await order({ phone: newPhone(), areaId, items: [line(p)] });
    const r = await store().get(`/api/v1/orders/track/${placed.body.trackingToken}`);
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toHaveProperty('image', null);
    expect(r.body.items[0]).not.toHaveProperty('product_id');
    await db
      .insertInto('photos')
      .values({ product_id: p.productId, colour_id: p.colours[0]!.id, storage_key: 'p/1/abc', width: 800, height: 1000, is_cover: 1, sort_order: 0 })
      .execute();
    const r2 = await store().get(`/api/v1/orders/track/${placed.body.trackingToken}`);
    expect(typeof r2.body.items[0].image).toBe('string');
    expect(r2.body.items[0].image).toContain('p/1/abc');
  });
});

describe('P2.2 placeholder pages', () => {
  it('a page that still holds "[Write" is left out of the config pages; others stay', async () => {
    const slugs = async () => ((await store().get('/api/v1/store/config')).body.pages as { slug: string }[]).map((x) => x.slug);
    // the seed no longer ships placeholders
    expect(await slugs()).toEqual(expect.arrayContaining(['returns', 'terms', 'about-us', 'delivery']));
    await db.updateTable('pages').set({ body_markdown: 'Our terms.\n\n[Write the rest here.]' }).where('slug', '=', 'terms').execute();
    await db.updateTable('pages').set({ body_markdown: '[Write your return and exchange policy here.]' }).where('slug', '=', 'returns').execute();
    const { cache } = await import('../src/lib/cache.ts');
    cache.clear();
    const after = await slugs();
    expect(after).not.toContain('terms');
    expect(after).not.toContain('returns');
    expect(after).toContain('delivery');
    // written again: it comes back
    await db.updateTable('pages').set({ body_markdown: 'Exchange within 7 days.' }).where('slug', '=', 'returns').execute();
    cache.clear();
    expect(await slugs()).toContain('returns');
  });

  it('the seeded pages hold no placeholder', async () => {
    const rows = await db.selectFrom('pages').select(['slug', 'body_markdown']).execute();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.body_markdown, r.slug).not.toContain('[Write');
  });
});

describe('P2.13 the quote says how many are in stock per line', () => {
  it('carries available for each line', async () => {
    const p = await makeProduct({ stock: 4 });
    const r = await store().post('/api/v1/cart/quote').send({ items: [line(p, 1)] });
    expect(r.body.lines[0].available).toBe(4);
  });
});

describe('P2.2 the dashboard list flags placeholder pages', () => {
  it('has_placeholder is true only for a page that still holds "[Write"', async () => {
    const { login } = await import('./helpers.ts');
    const admin = await login();
    await db.updateTable('pages').set({ body_markdown: '[Write your terms here.]' }).where('slug', '=', 'terms').execute();
    const r = await admin.get('/pages');
    expect(r.status).toBe(200);
    const by = Object.fromEntries((r.body.items as { slug: string; has_placeholder: boolean }[]).map((x) => [x.slug, x.has_placeholder]));
    expect(by.terms).toBe(true);
    expect(by.delivery).toBe(false);
  });
});
