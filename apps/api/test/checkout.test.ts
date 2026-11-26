import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { makeArea, makeProduct, newPhone, order, resetDb, rootQuery, stockOf, store } from './helpers.ts';

beforeEach(resetDb);

const line = (p: Awaited<ReturnType<typeof makeProduct>>, qty = 1, size = 0) => ({ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[size]!.id, qty });

describe('cart quote', () => {
  it('prices lines, delivery and reports stock problems', async () => {
    const p = await makeProduct({ priceCents: 4000, stock: 1 });
    const areaId = await makeArea('Downtown', 400);
    const r = await store().post('/api/v1/cart/quote').send({ items: [line(p, 2)], areaId });
    expect(r.status).toBe(200);
    expect(r.body.subtotalCents).toBe(8000);
    expect(r.body.deliveryFeeCents).toBe(400);
    expect(r.body.totalCents).toBe(8400);
    expect(r.body.problems).toEqual([expect.objectContaining({ problem: 'not_enough_stock', available: 1 })]);
  });
  it('explains an unknown code', async () => {
    const p = await makeProduct();
    const r = await store().post('/api/v1/cart/quote').send({ items: [line(p)], code: 'NOPE-1234' });
    expect(r.body.code).toMatchObject({ status: 'rejected', reason: 'not_found' });
  });
});

describe('placing an order', () => {
  it('creates the order, reserves stock, numbers it and records history', async () => {
    const p = await makeProduct({ priceCents: 4000, stock: 5 });
    const areaId = await makeArea();
    const r = await order({ phone: '070 123 456', areaId, items: [line(p, 2)], expectedTotalCents: 8400 });
    expect(r.status).toBe(201);
    expect(r.body.number).toBe('ADL-1001');
    expect(r.body.totalCents).toBe(8400);
    expect(r.body.trackingToken).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(await stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id)).toMatchObject({ on_hand: 5, reserved: 2, available: 3 });
    const c = await db.selectFrom('customers').selectAll().executeTakeFirstOrThrow();
    expect(c.phone).toBe('+96170123456'); // local number normalised to E.164
    const hist = await db.selectFrom('order_status_history').selectAll().execute();
    expect(hist).toHaveLength(1);
  });

  it('returns the first order for a repeated Idempotency-Key (one order, one reservation)', async () => {
    const p = await makeProduct({ stock: 5 });
    const areaId = await makeArea();
    const key = randomUUID();
    const body = { phone: newPhone(), areaId, items: [line(p)] };
    const a = await order(body, key);
    const b = await order(body, key);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.number).toBe(a.body.number);
    expect((await stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id)).reserved).toBe(1);
  });

  it('handles the same Idempotency-Key sent 10 times at once: exactly one order', async () => {
    const p = await makeProduct({ stock: 50 });
    const areaId = await makeArea();
    const key = randomUUID();
    const body = { phone: newPhone(), areaId, items: [line(p)] };
    const results = await Promise.all(Array.from({ length: 10 }, () => order(body, key)));
    const numbers = new Set(results.map((r) => r.body.number));
    expect(results.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(numbers.size).toBe(1);
    expect(Number((await rootQuery('SELECT COUNT(*) n FROM orders'))[0]!.n)).toBe(1);
    expect((await stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id)).reserved).toBe(1);
  });

  it('never oversells: 30 customers race for the last 3 units', async () => {
    const p = await makeProduct({ stock: 3 });
    const areaId = await makeArea();
    const results = await Promise.all(Array.from({ length: 30 }, () => order({ phone: newPhone(), areaId, items: [line(p)] })));
    const ok = results.filter((r) => r.status === 201);
    const soldOut = results.filter((r) => r.status === 409 && r.body.error.code === 'sold_out');
    expect(ok).toHaveLength(3);
    expect(soldOut).toHaveLength(27);
    expect(await stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id)).toMatchObject({ on_hand: 3, reserved: 3, available: 0 });
  });

  it('two carts locking the same two rows in opposite order do not deadlock', async () => {
    const p = await makeProduct({ stock: 100 });
    const areaId = await makeArea();
    const a = [line(p, 1, 0), line(p, 1, 1)];
    const b = [line(p, 1, 1), line(p, 1, 0)];
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => order({ phone: newPhone(), areaId, items: i % 2 ? a : b })));
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect((await stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id)).reserved).toBe(20);
    expect((await stockOf(p.productId, p.colours[0]!.id, p.sizes[1]!.id)).reserved).toBe(20);
  });

  it('gives gap-free, unique order numbers under concurrency', async () => {
    const p = await makeProduct({ stock: 100 });
    const areaId = await makeArea();
    const results = await Promise.all(Array.from({ length: 25 }, () => order({ phone: newPhone(), areaId, items: [line(p)] })));
    const nums = results.map((r) => Number(String(r.body.number).replace('ADL-', ''))).sort((x, y) => x - y);
    expect(nums).toEqual(Array.from({ length: 25 }, (_, i) => 1001 + i));
  });

  it('lets a single-use code be used once even when two orders race for it', async () => {
    const p = await makeProduct({ stock: 20, priceCents: 5000 });
    const areaId = await makeArea();
    await db.insertInto('promo_codes').values({ code: 'ONCE-0001', kind: 'percent', value: 10, max_uses: 1 }).execute();
    const results = await Promise.all(Array.from({ length: 8 }, () => order({ phone: newPhone(), areaId, items: [line(p)], code: 'once-0001' })));
    const applied = results.filter((r) => r.status === 201);
    expect(applied).toHaveLength(1);
    expect(applied[0]!.body.codeDiscountCents).toBe(500);
    expect(results.filter((r) => r.status === 422 && r.body.error.details?.reason === 'used_up')).toHaveLength(7);
    const c = await db.selectFrom('promo_codes').select('used_count').where('code', '=', 'ONCE-0001').executeTakeFirstOrThrow();
    expect(c.used_count).toBe(1);
    // the losing orders released their reservations
    expect((await stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id)).reserved).toBe(1);
  });

  it('enforces one use per phone for a code', async () => {
    const p = await makeProduct({ stock: 20 });
    const areaId = await makeArea();
    await db.insertInto('promo_codes').values({ code: 'WELCOME10', kind: 'percent', value: 10, max_uses_per_phone: 1 }).execute();
    const phone = newPhone();
    expect((await order({ phone, areaId, items: [line(p)], code: 'WELCOME10' })).status).toBe(201);
    const second = await order({ phone, areaId, items: [line(p)], code: 'WELCOME10' });
    expect(second.status).toBe(422);
    expect(second.body.error.details.reason).toBe('phone_limit');
    expect((await order({ phone: newPhone(), areaId, items: [line(p)], code: 'WELCOME10' })).status).toBe(201);
  });

  it('refuses a personal code from another phone', async () => {
    const p = await makeProduct();
    const areaId = await makeArea();
    await db.insertInto('promo_codes').values({ code: 'THANKS-ABC123', kind: 'percent', value: 10, phone: '+96170111111', max_uses: 1 }).execute();
    const r = await order({ phone: '+96170222222', areaId, items: [line(p)], code: 'THANKS-ABC123' });
    expect(r.status).toBe(422);
    expect(r.body.error.details.reason).toBe('wrong_phone');
  });

  it('stops the order when the price changed since the customer saw it', async () => {
    const p = await makeProduct({ priceCents: 4000 });
    const areaId = await makeArea('Downtown', 400);
    const r = await order({ phone: newPhone(), areaId, items: [line(p)], expectedTotalCents: 3000 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('price_changed');
    expect(r.body.error.details.totalCents).toBe(4400);
    expect((await stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id)).reserved).toBe(0);
  });

  it('applies the running promotion and the free-delivery threshold', async () => {
    const p = await makeProduct({ priceCents: 10000, stock: 10 });
    const areaId = await makeArea('Downtown', 400);
    await db.insertInto('promotions').values({ name: '20% hoodies', kind: 'percent', value: 20, target: 'categories', starts_at: new Date(Date.now() - 1000) }).execute();
    const promo = await db.selectFrom('promotions').select('id').executeTakeFirstOrThrow();
    await db.insertInto('promotion_categories').values({ promotion_id: promo.id, category_id: p.categoryId }).execute();
    await db.insertInto('settings').values({ key: 'freeDeliveryThresholdCents', value_json: '15000' }).execute();
    const r = await order({ phone: newPhone(), areaId, items: [line(p, 2)] });
    expect(r.status).toBe(201);
    expect(r.body.subtotalCents).toBe(16000);
    expect(r.body.promoSavingsCents).toBe(4000);
    expect(r.body.deliveryFeeCents).toBe(0);
    expect(r.body.totalCents).toBe(16000);
    const items = await db.selectFrom('order_items').selectAll().execute();
    expect(items[0]).toMatchObject({ unit_price_cents: 8000, original_price_cents: 10000, promotion_id: promo.id, line_total_cents: 16000 });
  });

  it('refuses blocked phones, honeypots, bad keys, hidden products and inactive areas', async () => {
    const p = await makeProduct();
    const areaId = await makeArea();
    await db.insertInto('customers').values({ phone: '+96170999999', name: 'X', is_blocked: 1 }).execute();
    expect((await order({ phone: '+96170999999', areaId, items: [line(p)] })).body.error.code).toBe('blocked');
    expect((await order({ phone: newPhone(), areaId, items: [line(p)], website: 'spam.com' })).status).toBe(400);
    expect((await order({ phone: newPhone(), areaId, items: [line(p)], fillMs: 300 })).status).toBe(400);
    expect((await store().post('/api/v1/orders').send({ name: 'A B', phone: newPhone(), areaId, address: 'Street 1', items: [line(p)] })).status).toBe(400);
    expect((await order({ phone: 'abc', areaId, items: [line(p)] })).body.error.details[0].path).toBe('phone');
    const hidden = await makeProduct({ status: 'draft' });
    expect((await order({ phone: newPhone(), areaId, items: [line(hidden)] })).body.error.code).toBe('unavailable');
    await db.updateTable('delivery_areas').set({ is_active: 0 }).execute();
    expect((await order({ phone: newPhone(), areaId, items: [line(p)] })).body.error.code).toBe('bad_area');
  });

  it('limits orders per phone number', async () => {
    const p = await makeProduct({ stock: 50 });
    const areaId = await makeArea();
    const phone = newPhone();
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await order({ phone, areaId, items: [line(p)] })).status);
    expect(codes).toEqual([201, 201, 201, 201, 201, 429]);
  });

  it('tracking page shows first name and area, never phone or address', async () => {
    const p = await makeProduct();
    const areaId = await makeArea('Downtown');
    const r = await order({ phone: newPhone(), areaId, items: [line(p)], name: 'Maya Khoury' });
    const t = await store().get(`/api/v1/orders/track/${r.body.trackingToken}`);
    expect(t.status).toBe(200);
    expect(t.body).toMatchObject({ firstName: 'Maya', area: 'Downtown', status: 'new' });
    expect(JSON.stringify(t.body)).not.toMatch(/Street 1|\+961/);
    expect((await store().get('/api/v1/orders/track/AAAAAAAAAAAAAAAAAAAAAAAA')).status).toBe(404);
  });
});
