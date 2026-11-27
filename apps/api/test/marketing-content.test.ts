import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { login, makeArea, makeProduct, newPhone, order, pngBuffer, resetDb, store, type Admin } from './helpers.ts';

let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});
const hour = 3600_000;

describe('promotions', () => {
  it('computes Scheduled, Running, Paused and Ended from dates, and prices follow without any job', async () => {
    const p = await makeProduct({ priceCents: 10000 });
    const sched = await owner.post('/promotions', { name: 'Later', kind: 'percent', value: 50, startsAt: new Date(Date.now() + hour) });
    expect(sched.body.status).toBe('scheduled');
    const run = await owner.post('/promotions', { name: 'Now', kind: 'fixed', value: 1500, target: 'categories', categoryIds: [p.categoryId], startsAt: new Date(Date.now() - hour) });
    expect(run.body.status).toBe('running');
    expect((await store().get(`/api/v1/products/${p.slug}`)).body.priceCents).toBe(8500);
    // move the scheduled one into the past: it is now running and, being better, it wins (no stacking)
    await db.updateTable('promotions').set({ starts_at: new Date(Date.now() - 1000) }).where('id', '=', sched.body.id).execute();
    await owner.post(`/promotions/${run.body.id}/resume`).expect(200); // clears caches
    expect((await store().get(`/api/v1/products/${p.slug}`)).body.priceCents).toBe(5000);
    expect((await owner.post(`/promotions/${sched.body.id}/pause`)).body.status).toBe('paused');
    expect((await store().get(`/api/v1/products/${p.slug}`)).body.priceCents).toBe(8500);
    expect((await owner.post(`/promotions/${run.body.id}/end`)).body.status).toBe('ended');
    expect((await store().get(`/api/v1/products/${p.slug}`)).body.priceCents).toBe(10000);
  });

  it('validates: percent 1-100, end after start, order offers need a minimum, targets required', async () => {
    const t = new Date();
    expect((await owner.post('/promotions', { name: 'x', kind: 'percent', value: 150, startsAt: t })).body.error.code).toBe('bad_value');
    expect((await owner.post('/promotions', { name: 'x', kind: 'fixed', value: 100, startsAt: t, endsAt: new Date(t.getTime() - 1) })).body.error.code).toBe('bad_window');
    expect((await owner.post('/promotions', { name: 'x', kind: 'order_amount', value: 2000, startsAt: t })).body.error.code).toBe('min_required');
    expect((await owner.post('/promotions', { name: 'x', kind: 'fixed', value: 100, target: 'products', startsAt: t })).body.error.code).toBe('targets_required');
  });

  it('an edit that changes only the name keeps the target and products (regression)', async () => {
    const p = await makeProduct();
    const c = await owner.post('/promotions', { name: 'A', kind: 'percent', value: 10, target: 'products', productIds: [p.productId], startsAt: new Date() });
    const e = await owner.patch(`/promotions/${c.body.id}`, { name: 'B' }, c.headers.etag);
    expect(e.status).toBe(200);
    expect(e.body).toMatchObject({ name: 'B', target: 'products' });
    expect(e.body.products.map((x: { id: number }) => x.id)).toEqual([p.productId]);
    expect((await owner.patch(`/promotions/${c.body.id}`, { name: 'C' }, c.headers.etag)).status).toBe(412);
  });

  it('previews the effect before saving and reports sales driven', async () => {
    const p = await makeProduct({ priceCents: 4000 });
    const prev = await owner.post('/promotions/preview', { name: 'x', kind: 'percent', value: 20, target: 'categories', categoryIds: [p.categoryId], startsAt: new Date() });
    expect(prev.body.productCount).toBe(1);
    expect(prev.body.example.sentence).toContain('$32.00 instead of $40.00');
    await owner.post('/promotions', { name: 'x', kind: 'percent', value: 20, target: 'categories', categoryIds: [p.categoryId], startsAt: new Date(Date.now() - 1000) });
    const areaId = await makeArea();
    await order({ phone: newPhone(), areaId, items: [{ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 2 }] }).expect(201);
    const list = (await owner.get('/promotions')).body.items;
    expect(list[0]).toMatchObject({ orders: 1, sales_cents: 6400 });
  });

  it('counts sales for an order offer (spend X, save Y) in the list and the report (regression)', async () => {
    const p = await makeProduct({ priceCents: 6000 });
    const offer = await owner.post('/promotions', { name: 'Spend $100, save $20', kind: 'order_amount', value: 2000, minOrderCents: 10000, startsAt: new Date(Date.now() - 1000) });
    expect(offer.status).toBe(201);
    const areaId = await makeArea();
    // $120 of goods, $20 off the order: $100 of sales (delivery is not sales)
    await order({ phone: newPhone(), areaId, items: [{ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 2 }] }).expect(201);
    // below the minimum: no offer, not counted
    await order({ phone: newPhone(), areaId, items: [{ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 1 }] }).expect(201);
    const row = (await owner.get('/promotions')).body.items.find((x: { id: number }) => x.id === offer.body.id);
    expect(row).toMatchObject({ orders: 1, sales_cents: 10000 });
    const report = await owner.get('/reports/promotions');
    expect(report.body.rows.find((x: { id: number }) => x.id === offer.body.id)).toMatchObject({ orders: 1, units: 2, sales_cents: 10000, discount_cents: 2000 });
  });
});

describe('promo codes and campaigns', () => {
  it('creates single and bulk codes, refuses duplicates, disables', async () => {
    const one = await owner.post('/codes', { code: 'summer-10', kind: 'percent', value: 10, maxUsesPerPhone: 1 });
    expect(one.body.code).toBe('SUMMER-10');
    expect((await owner.post('/codes', { code: 'SUMMER-10', kind: 'percent', value: 10 })).body.error.code).toBe('code_taken');
    const bulk = await owner.post('/codes/bulk', { prefix: 'gift', count: 120, kind: 'fixed', value: 500 });
    expect(bulk.body.codes).toHaveLength(120);
    expect(new Set(bulk.body.codes).size).toBe(120);
    expect(bulk.body.csv.split('\n')).toHaveLength(121);
    await owner.patch(`/codes/${one.body.id}`, { status: 'disabled' }).expect(200);
    const p = await makeProduct();
    const areaId = await makeArea();
    const r = await order({ phone: newPhone(), areaId, items: [{ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 1 }], code: 'SUMMER-10' });
    expect(r.body.error.details.reason).toBe('disabled');
  });

  it('campaign preview count equals the number of codes issued; blocked customers are left out', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ phone: `+9617${String(1000000 + i)}`.slice(0, 12), name: `C${i}`, delivered_count: i % 5, total_spent_cents: i * 1000, is_blocked: i === 29 ? 1 : 0 }));
    await db.insertInto('customers').values(rows).execute();
    const filter = { minDeliveredOrders: 3, minSpentCents: 5000 };
    const prev = await owner.post('/loyalty/campaigns/preview', { filter });
    const expected = rows.filter((r) => r.delivered_count >= 3 && r.total_spent_cents >= 5000 && !r.is_blocked).length;
    expect(prev.body.customers).toBe(expected);
    const c = await owner.post('/loyalty/campaigns', { name: 'VIP', filter, rewardKind: 'percent', rewardValue: 15, validDays: 14 });
    // campaigns run in the background: the request answers at once, then the codes appear
    expect(c.status).toBe(202);
    let done = c.body;
    for (let i = 0; i < 200 && done.status !== 'done'; i++) {
      await new Promise((r) => setTimeout(r, 50));
      done = (await owner.get(`/loyalty/campaigns/${c.body.id}`)).body;
    }
    expect(done.issued_count).toBe(expected);
    const unsent = await owner.get('/codes?source=campaign&sent=false&limit=500');
    expect(unsent.body.items).toHaveLength(expected);
    const send = await owner.post(`/codes/${unsent.body.items[0].id}/send`);
    expect(send.body.url).toMatch(/^https:\/\/wa\.me\//);
    expect(send.body.message).toContain('15%');
    expect((await owner.get('/codes?source=campaign&sent=false&limit=500')).body.items).toHaveLength(expected - 1);
  });
});

describe('content and settings', () => {
  it('saving one setting keeps the others (regression)', async () => {
    await owner.patch('/settings', { lowStockThreshold: 5 }).expect(200);
    const r = await owner.patch('/settings', { topBarText: 'Free delivery this week' });
    expect(r.body).toMatchObject({ lowStockThreshold: 5, topBarText: 'Free delivery this week', refusalLimit: 2 });
    expect(r.body.templates.confirmOrder).toContain('{order}');
    expect((await store().get('/api/v1/store/config')).body.topBarText).toBe('Free delivery this week');
  });

  it('renaming a delivery area does not reactivate it (regression)', async () => {
    const a = await owner.post('/delivery-areas', { name: 'Coastal', feeCents: 800, isActive: false });
    const r = await owner.patch(`/delivery-areas/${a.body.id}`, { name: 'Coastal & Marina' });
    expect(r.body).toMatchObject({ name: 'Coastal & Marina', is_active: false });
  });

  it('home slides upload a picture, respect dates and show on the store', async () => {
    const r = await owner.agent
      .post('/api/v1/admin/home-slides')
      .set('X-Requested-With', 'adlouni-admin')
      .field('title', '20% off all hoodies')
      .field('buttonText', 'Shop hoodies')
      .attach('image', await pngBuffer(1600, 900), 'hero.png');
    expect(r.status).toBe(201);
    let home = await store().get('/api/v1/store/home');
    expect(home.body.slides).toHaveLength(1);
    expect(home.body.slides[0].image.large).toMatch(/-1600\.webp$/);
    await owner.agent.patch(`/api/v1/admin/home-slides/${r.body.id}`).set('X-Requested-With', 'adlouni-admin').field('endsAt', new Date(Date.now() - 1000).toISOString()).expect(200);
    home = await store().get('/api/v1/store/home');
    expect(home.body.slides).toHaveLength(0);
  });

  it('information pages are edited and served', async () => {
    const list = (await owner.get('/pages')).body.items;
    const returns = list.find((p: { slug: string }) => p.slug === 'returns');
    await owner.patch(`/pages/${returns.id}`, { bodyMarkdown: 'Exchanges within 14 days.' }).expect(200);
    expect((await store().get('/api/v1/pages/returns')).body.body_markdown).toBe('Exchanges within 14 days.');
  });

  it('records every change in the activity log, owner only', async () => {
    await owner.patch('/settings', { refusalLimit: 3 });
    const log = await owner.get('/activity?entity=settings');
    expect(log.body.items[0]).toMatchObject({ entity: 'settings', action: 'update', actor_name: 'Owner' });
  });
});
