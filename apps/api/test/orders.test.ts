import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { createStaff, login, makeArea, makeProduct, newPhone, order, resetDb, stockOf, type Admin } from './helpers.ts';

let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

async function placed(opts: { stock?: number; qty?: number; phone?: string; code?: string; priceCents?: number } = {}) {
  const p = await makeProduct({ stock: opts.stock ?? 10, priceCents: opts.priceCents ?? 4000 });
  const areaId = await makeArea();
  const line = { productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: opts.qty ?? 2 };
  const r = await order({ phone: opts.phone ?? newPhone(), areaId, items: [line], ...(opts.code ? { code: opts.code } : {}) });
  expect(r.status).toBe(201);
  const o = await db.selectFrom('orders').select(['id', 'customer_id']).where('number', '=', r.body.number).executeTakeFirstOrThrow();
  return { p, line, areaId, orderId: o.id, customerId: o.customer_id, number: r.body.number as string };
}
const stock = (x: Awaited<ReturnType<typeof placed>>) => stockOf(x.p.productId, x.line.colourId, x.line.sizeId);
const move = (id: number, to: string, extra: object = {}) => owner.post(`/orders/${id}/status`, { to, ...extra });

describe('order lifecycle and stock', () => {
  it('New -> Confirmed -> Shipped -> Delivered moves stock exactly as specified and issues one loyalty code', async () => {
    const x = await placed({ stock: 10, qty: 2 });
    expect(await stock(x)).toMatchObject({ on_hand: 10, reserved: 2 });
    await move(x.orderId, 'confirmed').expect(200);
    expect(await stock(x)).toMatchObject({ on_hand: 10, reserved: 2 });
    await move(x.orderId, 'shipped', { courierName: 'Ali' }).expect(200);
    expect(await stock(x)).toMatchObject({ on_hand: 8, reserved: 0, available: 8 });
    const d = await move(x.orderId, 'delivered');
    expect(d.status).toBe(200);
    expect(d.body.issuedCodes).toHaveLength(1);
    expect(d.body.issuedCodes[0].code).toMatch(/^THANKS-[A-Z0-9]{6}$/);
    const code = await db.selectFrom('promo_codes').selectAll().where('source_order_id', '=', x.orderId).executeTakeFirstOrThrow();
    expect(code).toMatchObject({ kind: 'percent', value: 10, max_uses: 1, source: 'loyalty' });
    const c = await db.selectFrom('customers').selectAll().where('id', '=', x.customerId).executeTakeFirstOrThrow();
    expect(c).toMatchObject({ delivered_count: 1, total_spent_cents: 8400 });
    const again = await move(x.orderId, 'delivered');
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('invalid_transition');
    expect(await db.selectFrom('promo_codes').select('id').where('source_order_id', '=', x.orderId).execute()).toHaveLength(1);
    const hist = (await owner.get(`/orders/${x.orderId}`)).body.history.map((h: { to_status: string }) => h.to_status);
    expect(hist).toEqual(['new', 'confirmed', 'shipped', 'delivered']);
  });

  it('cancelling releases the reservation and gives the code use back', async () => {
    await db.insertInto('promo_codes').values({ code: 'ONCE-AAAA', kind: 'fixed', value: 500, max_uses: 1 }).execute();
    const x = await placed({ code: 'ONCE-AAAA' });
    expect((await db.selectFrom('promo_codes').select('used_count').executeTakeFirstOrThrow()).used_count).toBe(1);
    expect((await move(x.orderId, 'cancelled')).body.error.code).toBe('reason_required');
    await move(x.orderId, 'cancelled', { reason: 'Customer did not answer' }).expect(200);
    expect(await stock(x)).toMatchObject({ reserved: 0, on_hand: 10 });
    expect((await db.selectFrom('promo_codes').select('used_count').executeTakeFirstOrThrow()).used_count).toBe(0);
    expect((await db.selectFrom('code_redemptions').select('voided_at').executeTakeFirstOrThrow()).voided_at).toBeTruthy();
    // the code can be used again by someone else
    const p = x.p;
    const r = await order({ phone: newPhone(), areaId: x.areaId, items: [x.line], code: 'ONCE-AAAA' });
    expect(r.status).toBe(201);
    void p;
  });

  it('a refusal puts stock back and suggests the blocklist at the limit', async () => {
    const phone = newPhone();
    const x1 = await placed({ phone });
    await move(x1.orderId, 'confirmed');
    await move(x1.orderId, 'shipped');
    const r1 = await move(x1.orderId, 'refused', { reason: 'Refused at the door' });
    expect(r1.body.suggestBlock).toBe(false);
    expect(await stock(x1)).toMatchObject({ on_hand: 10, reserved: 0 });
    const areaId = x1.areaId;
    const o2 = await order({ phone, areaId, items: [x1.line] });
    const id2 = (await db.selectFrom('orders').select('id').where('number', '=', o2.body.number).executeTakeFirstOrThrow()).id;
    await move(id2, 'confirmed');
    await move(id2, 'shipped');
    const r2 = await move(id2, 'refused', { reason: 'Refused again' });
    expect(r2.body.suggestBlock).toBe(true); // default refusal limit 2
    await owner.post(`/customers/${x1.customerId}/block`, { reason: 'Refused twice' }).expect(200);
    expect((await order({ phone, areaId, items: [x1.line] })).body.error.code).toBe('blocked');
  });

  it('two staff shipping the same order at the same moment: one wins, stock moves once', async () => {
    const x = await placed({ qty: 1 });
    await move(x.orderId, 'confirmed');
    const s = await createStaff('packer@x.test', { orders: 'edit' });
    const packer = await login(s.email, s.password);
    const [a, b] = await Promise.all([move(x.orderId, 'shipped'), packer.post(`/orders/${x.orderId}/status`, { to: 'shipped' })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await stock(x)).toMatchObject({ on_hand: 9, reserved: 0 });
  });

  it('edits before shipping re-reserve stock and re-price; edits after shipping are refused', async () => {
    const x = await placed({ qty: 2, priceCents: 4000 });
    const other = x.p.sizes[1]!.id;
    const r = await owner.patch(`/orders/${x.orderId}`, { items: [{ ...x.line, sizeId: other, qty: 3 }], address: 'New street 5' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total_cents: 12400, address: 'New street 5' });
    expect(await stock(x)).toMatchObject({ reserved: 0 });
    expect(await stockOf(x.p.productId, x.line.colourId, other)).toMatchObject({ reserved: 3 });
    const tooMany = await owner.patch(`/orders/${x.orderId}`, { items: [{ ...x.line, qty: 50 }] });
    expect(tooMany.body.error.code).toBe('sold_out');
    expect(await stockOf(x.p.productId, x.line.colourId, other)).toMatchObject({ reserved: 3 }); // unchanged after the failed edit
    await move(x.orderId, 'confirmed');
    await move(x.orderId, 'shipped');
    expect((await owner.patch(`/orders/${x.orderId}`, { address: 'Too late 1' })).body.error.code).toBe('not_editable');
  });

  it('a full return restocks, disables the unused reward and moves the order to Returned', async () => {
    const x = await placed({ qty: 2 });
    for (const s of ['confirmed', 'shipped', 'delivered']) await move(x.orderId, s);
    const item = (await owner.get(`/orders/${x.orderId}`)).body.items[0];
    const partial = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: item.id, qty: 1, restock: true }] });
    expect(partial.body.orderStatus).toBe('delivered');
    expect((await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: item.id, qty: 2 }] })).body.error.code).toBe('too_many');
    const rest = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', reason: 'Too small', items: [{ orderItemId: item.id, qty: 1, restock: false }] });
    expect(rest.body.orderStatus).toBe('returned');
    expect(await stock(x)).toMatchObject({ on_hand: 9 }); // 10 - 2 shipped + 1 resellable
    expect((await db.selectFrom('promo_codes').select('status').where('source_order_id', '=', x.orderId).executeTakeFirstOrThrow()).status).toBe('disabled');
    expect(await db.selectFrom('customers').select(['delivered_count', 'total_spent_cents']).where('id', '=', x.customerId).executeTakeFirstOrThrow()).toEqual({ delivered_count: 0, total_spent_cents: 0 });
  });

  it('an exchange creates a linked free order that reserves the replacement', async () => {
    const x = await placed({ qty: 1 });
    for (const s of ['confirmed', 'shipped', 'delivered']) await move(x.orderId, s);
    const item = (await owner.get(`/orders/${x.orderId}`)).body.items[0];
    const swap = { ...x.line, sizeId: x.p.sizes[2]!.id, qty: 1 };
    const r = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'exchange', items: [{ orderItemId: item.id, qty: 1 }], replacement: [swap] });
    expect(r.status).toBe(201);
    const ex = await db.selectFrom('orders').selectAll().where('id', '=', r.body.replacementOrderId).executeTakeFirstOrThrow();
    expect(ex).toMatchObject({ total_cents: 0, status: 'confirmed', exchange_of_order_id: x.orderId });
    expect(await stockOf(x.p.productId, x.line.colourId, swap.sizeId)).toMatchObject({ reserved: 1 });
  });

  it('milestone rules reward the Nth delivered order', async () => {
    await owner.post('/loyalty/rules', { name: 'Third order', kind: 'milestone', orderNumber: 2, rewardKind: 'free_delivery' }).expect(201);
    const phone = newPhone();
    const x = await placed({ phone });
    for (const s of ['confirmed', 'shipped', 'delivered']) await move(x.orderId, s);
    const o2 = await order({ phone, areaId: x.areaId, items: [x.line] });
    const id2 = (await db.selectFrom('orders').select('id').where('number', '=', o2.body.number).executeTakeFirstOrThrow()).id;
    for (const s of ['confirmed', 'shipped']) await move(id2, s);
    const d = await move(id2, 'delivered');
    expect(d.body.issuedCodes.map((c: { kind: string }) => c.kind).sort()).toEqual(['free_delivery', 'percent']);
  });
});

describe('order admin lists and tools', () => {
  it('counts New orders for the badge and lists with search and keyset paging', async () => {
    for (let i = 0; i < 5; i++) await placed();
    expect((await owner.get('/orders/count')).body.count).toBe(5);
    const counts = (await owner.get('/orders/counts')).body;
    expect(counts).toMatchObject({ new: 5, confirmed: 0 });
    const page1 = await owner.get('/orders?limit=2');
    const page2 = await owner.get(`/orders?limit=2&cursor=${page1.body.nextCursor}`);
    const ids = [...page1.body.items, ...page2.body.items].map((o: { id: number }) => o.id);
    expect(new Set(ids).size).toBe(4);
    expect((await owner.get('/orders?q=ADL-1003')).body.items.map((o: { number: string }) => o.number)).toEqual(['ADL-1003']);
    expect((await owner.get('/orders?q=1003')).body.items).toHaveLength(1);
  });

  it('builds WhatsApp links from templates and packing slips', async () => {
    const x = await placed();
    const w = await owner.get(`/orders/${x.orderId}/whatsapp?template=confirmOrder`);
    expect(w.body.url).toMatch(/^https:\/\/wa\.me\/961\d+\?text=/);
    expect(w.body.message).toContain(x.number);
    const slips = await owner.get(`/orders/slips/print?ids=${x.orderId}`);
    expect(slips.body.slips[0]).toMatchObject({ number: x.number, cashToCollect: '$84.00' });
  });

  it('bulk-confirms and reports each order', async () => {
    const a = await placed();
    const b = await placed();
    await move(b.orderId, 'cancelled', { reason: 'test' });
    const r = await owner.post('/orders/bulk-status', { ids: [a.orderId, b.orderId], to: 'confirmed' });
    expect(r.body.results).toEqual([{ id: a.orderId, ok: true }, { id: b.orderId, ok: false, error: 'invalid_transition' }]);
  });
});
