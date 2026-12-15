import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { login, makeArea, makeProduct, newPhone, order, pngBuffer, resetDb, type Admin } from './helpers.ts';

/** Bugs found by the 2026-11-27 check of the assistant (MCP) tools, each with what used to happen. */

let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

const lastLog = async (entity: string, action: string) =>
  db.selectFrom('activity_log').selectAll().where('entity', '=', entity).where('action', '=', action).orderBy('id', 'desc').executeTakeFirst();

describe('reordering needs the whole list', () => {
  it('refuses a partial, unknown or repeated list for sizes and logs a full one', async () => {
    const set = (await owner.post('/size-sets', { name: 'Shoes', sizes: ['38', '39', '40'] }).expect(201)).body;
    const [a, b, c] = set.sizes.map((s: { id: number }) => s.id);
    // was: 204/200 and two sizes left on the same position
    const partial = await owner.put(`/size-sets/${set.id}/order`, { ids: [a, b] });
    expect(partial.status).toBe(422);
    expect(partial.body.error).toMatchObject({ code: 'incomplete_list', details: { missing: [c] } });
    expect((await owner.put(`/size-sets/${set.id}/order`, { ids: [a, b, c, 999999] })).body.error.details.unknown).toEqual([999999]);
    expect((await owner.put(`/size-sets/${set.id}/order`, { ids: [a, b, c, a] })).body.error.details.repeated).toEqual([a]);
    const ok = await owner.put(`/size-sets/${set.id}/order`, { ids: [c, b, a] }).expect(200);
    expect(ok.body.sizes.map((s: { sort_order: number }) => s.sort_order)).toEqual([1, 2, 3]);
    expect((await lastLog('size_set', 'reorder_sizes'))?.after_json).toEqual([c, b, a]);
  });

  it('applies to categories, delivery areas, slides and photos too, and each full reorder is logged', async () => {
    const p = await makeProduct();
    const second = await makeArea('Uptown', 500);
    const first = await makeArea('Downtown', 400);
    expect((await owner.put('/categories/order', { ids: [999999] })).status).toBe(422);
    expect((await owner.put('/delivery-areas/order', { ids: [second] })).status).toBe(422);
    await owner.put('/delivery-areas/order', { ids: [second, first] }).expect(204);
    expect((await lastLog('delivery_area', 'reorder'))?.after_json).toEqual([second, first]);
    await owner.put('/categories/order', { ids: [p.categoryId] }).expect(204);

    const up = await owner.agent
      .post(`/api/v1/admin/products/${p.productId}/photos`)
      .set('X-Requested-With', 'adlouni-admin')
      .attach('files', await pngBuffer(400, 400), 'a.png')
      .attach('files', await pngBuffer(400, 400), 'b.png')
      .expect(201);
    const [ph1, ph2] = up.body.photos.map((x: { id: number }) => x.id);
    expect((await owner.put(`/products/${p.productId}/photos/order`, { ids: [ph2] })).status).toBe(422);
    await owner.put(`/products/${p.productId}/photos/order`, { ids: [ph2, ph1] }).expect(200);
    expect((await lastLog('product', 'reorder_photos'))?.after_json).toEqual([ph2, ph1]);
    // cover and colour changes are logged too (they were not)
    await owner.patch(`/products/${p.productId}/photos/${ph2}`, { isCover: true, colourId: p.colours[0]!.id }).expect(200);
    expect((await lastLog('product', 'update_photo'))?.after_json).toMatchObject({ photoId: ph2, isCover: true, colourId: p.colours[0]!.id });
  });
});

describe('activity log details', () => {
  it('logs colour edits and page/size chart changes with before and after, and skips bulk updates that changed nothing', async () => {
    const p = await makeProduct({ colours: ['Red'] });
    await owner.patch(`/products/${p.productId}/colours/${p.colours[0]!.id}`, { name: 'Crimson' }).expect(200);
    expect(await lastLog('product', 'update_colour')).toMatchObject({ before_json: { name: 'Red' }, after_json: { name: 'Crimson' } });

    const page = (await owner.post('/pages', { slug: 'help', title: 'Help', bodyMarkdown: 'old' }).expect(201)).body;
    await owner.patch(`/pages/${page.id}`, { bodyMarkdown: 'new' }).expect(200);
    expect(await lastLog('page', 'update')).toMatchObject({ before_json: { bodyMarkdown: 'old' }, after_json: { bodyMarkdown: 'new' } });
    await owner.del(`/pages/${page.id}`).expect(204);
    expect((await lastLog('page', 'delete'))?.before_json).toMatchObject({ slug: 'help' });

    const chart = (await owner.post('/size-charts', { name: 'C', table: { columns: ['Chest'], rows: [{ size: 'M', values: ['1'] }] } }).expect(201)).body;
    await owner.patch(`/size-charts/${chart.id}`, { name: 'C2' }).expect(200);
    expect(await lastLog('size_chart', 'update')).toMatchObject({ before_json: { name: 'C' }, after_json: { name: 'C2' } });

    const before = await db.selectFrom('activity_log').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
    expect((await owner.post('/products/bulk', { ids: [999999], action: 'feature' }).expect(200)).body.updated).toBe(0);
    const after = await db.selectFrom('activity_log').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
    expect(Number(after.n)).toBe(Number(before.n));
  });
});

describe('promotions, stock and delivery areas', () => {
  it('refuses to pause or resume an ended promotion', async () => {
    const pr = (await owner.post('/promotions', { name: 'P', kind: 'percent', value: 10, startsAt: new Date(Date.now() - 1000) }).expect(201)).body;
    await owner.post(`/promotions/${pr.id}/end`).expect(200);
    // was: 200 with status still "ended"
    const r = await owner.post(`/promotions/${pr.id}/resume`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('already_ended');
    expect((await owner.post(`/promotions/${pr.id}/pause`)).status).toBe(409);
  });

  it('says stock cannot go below zero instead of blaming open orders', async () => {
    const p = await makeProduct({ stock: 1 });
    const r = await owner.put(`/products/${p.productId}/stock`, { items: [{ colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, add: -5 }] });
    expect(r.status).toBe(422);
    expect(r.body.error).toMatchObject({ code: 'below_zero', message: 'Only 1 on hand; stock cannot go below 0.' });
  });

  it('puts a new delivery area at the end and answers with true/false, not 1/0', async () => {
    await makeArea('Downtown', 400);
    const area = (await owner.post('/delivery-areas', { name: 'Hills', feeCents: 700, isActive: false }).expect(201)).body;
    expect(area.is_active).toBe(false);
    const list = (await owner.get('/delivery-areas').expect(200)).body.items;
    expect(list[list.length - 1].id).toBe(area.id);
    expect((await owner.patch(`/delivery-areas/${area.id}`, { isActive: true }).expect(200)).body.is_active).toBe(true);
    expect((await owner.post('/categories', { name: 'Hidden', isVisible: false }).expect(201)).body.is_visible).toBe(false);
    const rule = (await owner.post('/loyalty/rules', { name: 'R', kind: 'next_order', rewardKind: 'percent', rewardValue: 5, isActive: false }).expect(201)).body;
    expect(rule.is_active).toBe(false);
  });
});

describe('errors and lists', () => {
  it('names the missing record, refuses a broken cursor and an unknown time zone', async () => {
    const set = await db.selectFrom('size_sets').select('id').executeTakeFirstOrThrow();
    const r = await owner.post('/products', { title: 'X', categoryId: 999999, sizeSetId: set.id, priceCents: 1000 });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('bad_reference');
    expect(r.body.error.message).toContain('category');

    // was: the first page again, as if no cursor had been sent
    const bad = await owner.get('/orders?cursor=garbage');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('bad_cursor');

    // was: saved, and then every report failed with a server error
    const tz = await owner.patch('/settings', { store: { timeZone: 'Not/AZone' } });
    expect(tz.status).toBe(400);
    expect((await owner.get('/reports/sales').expect(200)).body.totals).toBeDefined();
  });

  it('shows codes past their expiry as expired without waiting for the job', async () => {
    const code = (await owner.post('/codes', { kind: 'percent', value: 10, code: 'OLD-CODE' }).expect(201)).body;
    await owner.patch(`/codes/${code.id}`, { expiresAt: new Date(Date.now() - 60_000) }).expect(200);
    expect((await owner.get('/codes?status=expired').expect(200)).body.items.map((c: { id: number }) => c.id)).toEqual([code.id]);
    expect((await owner.get('/codes?status=active').expect(200)).body.items).toEqual([]);
    expect((await owner.get('/codes').expect(200)).body.items[0].status).toBe('expired');
  });
});

describe('orders', () => {
  it('counts refusal rates against every order placed, and lists what each return took back', async () => {
    const p = await makeProduct();
    const areaId = await makeArea();
    const line = { productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 1 };
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await order({ phone: newPhone(), areaId, items: [line] });
      expect(r.status).toBe(201);
      ids.push((await db.selectFrom('orders').select('id').where('number', '=', r.body.number).executeTakeFirstOrThrow()).id);
    }
    const [cancel, refuse, deliver] = ids as [number, number, number, number];
    await owner.post(`/orders/${cancel}/status`, { to: 'cancelled', reason: 'test' }).expect(200);
    for (const to of ['confirmed', 'shipped']) await owner.post(`/orders/${refuse}/status`, { to }).expect(200);
    await owner.post(`/orders/${refuse}/status`, { to: 'refused', reason: 'test' }).expect(200);
    for (const to of ['confirmed', 'shipped', 'delivered']) await owner.post(`/orders/${deliver}/status`, { to }).expect(200);

    // was: placed 2 (cancelled and refused left out) and both rates 50% of that, or 100% with more of them
    const rep = (await owner.get('/reports/refusals').expect(200)).body;
    expect(rep.placed).toBe(4);
    expect(rep.cancelledRate).toBe(0.25);
    expect(rep.refusedRate).toBe(0.25);

    const o = (await owner.get(`/orders/${deliver}`).expect(200)).body;
    await owner.post(`/orders/${deliver}/returns`, { kind: 'return', reason: 'too small', items: [{ orderItemId: o.items[0].id, qty: 1, restock: false }] }).expect(201);
    const after = (await owner.get(`/orders/${deliver}`).expect(200)).body;
    expect(after.returns[0].items).toEqual([{ order_item_id: o.items[0].id, title: p.title, colour: p.colours[0]!.name, size: p.sizes[0]!.label, qty: 1, restocked: false, backToStock: false, refund_cents: 4000 }]); // backToStock and refund_cents added by audit P4.5 and P1.5
  });
});
