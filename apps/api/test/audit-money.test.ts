/**
 * Audit fixes, money and records (docs/audit-fixes-plan.md): P0.3, P1.1 to P1.10 and the API parts of P4.
 * Partial returns, exchanges, damaged items, refunds in the reports, refused orders giving a code back,
 * exchange orders earning nothing.
 */
import { Kysely, MysqlDialect } from 'kysely';
import { createPool } from 'mysql2';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import type { DB } from '../src/db/schema.ts';
import { COUNTED_STATUSES, isRevenueOrder } from '../src/lib/order-status.ts';
import { addDays, localDay } from '../src/lib/time.ts';
import { fixPhones } from '../src/services/fix-phones.ts';
import { rollUp } from '../src/services/reports.ts';
import { createStaff, login, makeArea, makeProduct, newPhone, order, resetDb, rootQuery, stockOf, type Admin } from './helpers.ts';

let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

type Made = Awaited<ReturnType<typeof makeProduct>>;
const lineOf = (p: Made, qty = 1, size = 0) => ({ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[size]!.id, qty });
const move = (id: number, to: string, extra: object = {}) => owner.post(`/orders/${id}/status`, { to, ...extra });

/** Places an order of the given lines. The area has no delivery fee unless asked, so totals are the goods. */
async function place(items: Array<ReturnType<typeof lineOf>>, opts: { phone?: string; code?: string; fee?: number } = {}) {
  const areaId = await makeArea(`Area ${opts.fee ?? 0}`, opts.fee ?? 0);
  const r = await order({ phone: opts.phone ?? newPhone(), areaId, items, ...(opts.code ? { code: opts.code } : {}) });
  expect(r.status).toBe(201);
  const o = await db.selectFrom('orders').selectAll().where('number', '=', r.body.number).executeTakeFirstOrThrow();
  return { orderId: o.id, customerId: o.customer_id, areaId, phone: o.phone };
}
async function deliver(id: number) {
  for (const s of ['confirmed', 'shipped', 'delivered']) await move(id, s).expect(200);
}
const detail = async (id: number) => (await owner.get(`/orders/${id}`)).body;
const customerOf = (id: number) => db.selectFrom('customers').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const today = () => localDay(new Date(), 'Asia/Beirut');

describe('P0.3 one list of statuses that count as sales', () => {
  it('counts new to returned, never cancelled or refused, and never a free exchange order', () => {
    expect([...COUNTED_STATUSES]).toEqual(['new', 'confirmed', 'shipped', 'delivered', 'returned']);
    expect(isRevenueOrder({ status: 'delivered', exchange_of_order_id: null })).toBe(true);
    expect(isRevenueOrder({ status: 'returned' })).toBe(true);
    expect(isRevenueOrder({ status: 'cancelled' })).toBe(false);
    expect(isRevenueOrder({ status: 'refused' })).toBe(false);
    expect(isRevenueOrder({ status: 'confirmed', exchange_of_order_id: 7 })).toBe(false);
  });
});

describe('P1.1 one phone rule', () => {
  it('stores every way of typing the same mobile number as one number, and refuses 123456', async () => {
    const p = await makeProduct({ stock: 50 });
    const areaId = await makeArea();
    for (const typed of ['961 70 123 456', '0096170123456', '+961 70 123 456', '70 123 456', '070 123 456']) {
      const r = await order({ phone: typed, areaId, items: [lineOf(p)] });
      expect(r.status, typed).toBe(201);
    }
    const customers = await db.selectFrom('customers').select('phone').execute();
    expect(customers.map((c) => c.phone)).toEqual(['+96170123456']);
    expect((await order({ phone: '03 123 456', areaId, items: [lineOf(p)] })).status).toBe(201);
    expect((await db.selectFrom('customers').select('phone').where('phone', '=', '+9613123456').execute())).toHaveLength(1);
    const bad = await order({ phone: '123456', areaId, items: [lineOf(p)] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('validation_failed');
  });

  it('the data fix lists, corrects and merges doubled country codes, and is safe to run twice', async () => {
    const admin = new Kysely<DB>({ dialect: new MysqlDialect({ pool: createPool({ uri: process.env.DATABASE_ADMIN_URL!, timezone: 'Z', supportBigNumbers: true, bigNumberStrings: false, connectionLimit: 2 }) }) });
    try {
      const p = await makeProduct({ stock: 20 });
      const x = await place([lineOf(p)], { phone: '+96170123456' }); // the right number
      const y = await place([lineOf(p)], { phone: '+96171555666' }); // typed with the country code, stored wrong below
      // what the old rule saved for "961 70 123 456" and "961 71 555 666"
      await rootQuery("UPDATE customers SET phone = '+96196171555666' WHERE id = ?", [y.customerId]);
      await rootQuery("UPDATE orders SET phone = '+96196171555666' WHERE customer_id = ?", [y.customerId]);
      const dup = await db.insertInto('customers').values({ phone: '+96196170123456', name: 'Same person', order_count: 1, delivered_count: 1, total_spent_cents: 5000 }).executeTakeFirstOrThrow();
      await db.insertInto('promo_codes').values({ code: 'PERSONAL-1', kind: 'fixed', value: 100, phone: '+96196170123456', customer_id: Number(dup.insertId) }).execute();
      await db.insertInto('customers').values({ phone: '+96196112345', name: 'Not a mobile' }).execute();

      const dry = await fixPhones(admin, { apply: false });
      expect(dry.bad.map((b) => [b.from, b.to])).toEqual([
        ['+96196112345', null],
        ['+96196170123456', '+96170123456'],
        ['+96196171555666', '+96171555666'],
      ]);
      expect(dry.unfixable.map((b) => b.from)).toEqual(['+96196112345']);
      expect(await db.selectFrom('customers').select('id').where('phone', 'like', '+961961%').execute()).toHaveLength(3); // dry run writes nothing

      const done = await fixPhones(admin, { apply: true });
      expect(done.changed).toMatchObject({ customersMerged: 1, customersRenamed: 1, orders: 1, promoCodes: 1 });
      const left = (await db.selectFrom('customers').select(['phone', 'order_count', 'total_spent_cents']).orderBy('id').execute());
      expect(left.map((c) => c.phone)).toEqual(['+96170123456', '+96171555666', '+96196112345']);
      expect(left[0]).toMatchObject({ order_count: 2, total_spent_cents: 5000 }); // counters added up on the merge
      expect((await db.selectFrom('promo_codes').select(['customer_id', 'phone']).where('code', '=', 'PERSONAL-1').executeTakeFirstOrThrow())).toEqual({ customer_id: x.customerId, phone: '+96170123456' });
      expect(await db.selectFrom('orders').select('id').where('phone', 'like', '+961961%').execute()).toHaveLength(0);

      const again = await fixPhones(admin, { apply: true });
      expect(again.bad.map((b) => b.from)).toEqual(['+96196112345']); // only the one a person must look at
      expect(again.changed).toEqual({ customersRenamed: 0, customersMerged: 0, orders: 0, promoCodes: 0, redemptions: 0 });
    } finally {
      await admin.destroy();
    }
  });
});

describe('P1.2 a delivered order leaves Delivered only through Record a return', () => {
  it('refuses the status move with the right message and offers no move', async () => {
    const p = await makeProduct({ stock: 10 });
    const x = await place([lineOf(p, 2)]);
    await deliver(x.orderId);
    const r = await move(x.orderId, 'returned');
    expect(r.status).toBe(422);
    expect(r.body.error).toMatchObject({ code: 'use_return', message: 'Record the return from the order page.' });
    expect((await detail(x.orderId)).allowedMoves).toEqual([]);
    expect((await detail(x.orderId)).status).toBe('delivered');
  });

  it('the list script finds orders moved to returned by status in the activity log', async () => {
    const { listReturnedByStatus } = await import('../scripts/list-returned-by-status.ts');
    const p = await makeProduct({ stock: 10 });
    const x = await place([lineOf(p, 2)]);
    await deliver(x.orderId);
    // an order from before the rule: moved by status, with the same log entry the old code wrote
    await rootQuery("UPDATE orders SET status = 'returned' WHERE id = ?", [x.orderId]);
    await db.insertInto('activity_log').values({ actor_type: 'staff', entity: 'order', entity_id: x.orderId, action: 'status_returned', before_json: JSON.stringify({ status: 'delivered' }), after_json: JSON.stringify({ status: 'returned' }) }).execute();
    const rows = await listReturnedByStatus(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ orderId: x.orderId, units: 2, earlierReturnedUnits: 0 });
  });
});

describe('P1.3 an exchange does not count toward everything returned', () => {
  it('exchange line A, return line B: the order stays Delivered. Return both lines: Returned', async () => {
    const a = await makeProduct({ stock: 10, priceCents: 3000 });
    const b = await makeProduct({ stock: 10, priceCents: 2000 });
    const x = await place([lineOf(a), lineOf(b)]);
    await deliver(x.orderId);
    const items = (await detail(x.orderId)).items as Array<{ id: number; product_id: number }>;
    const A = items.find((i) => i.product_id === a.productId)!;
    const B = items.find((i) => i.product_id === b.productId)!;
    const ex = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'exchange', items: [{ orderItemId: A.id, qty: 1 }], replacement: [lineOf(a, 1, 1)] });
    expect(ex.status).toBe(201);
    const ret = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: B.id, qty: 1 }] });
    expect(ret.body.orderStatus).toBe('delivered');
    expect((await detail(x.orderId)).status).toBe('delivered');
    expect(ex.body.refundCents).toBe(0);

    const y = await place([lineOf(a), lineOf(b)]);
    await deliver(y.orderId);
    const lines = (await detail(y.orderId)).items as Array<{ id: number }>;
    const both = await owner.post(`/orders/${y.orderId}/returns`, { kind: 'return', items: lines.map((l) => ({ orderItemId: l.id, qty: 1 })) });
    expect(both.body.orderStatus).toBe('returned');
  });
});

describe('P1.4 a free exchange order is not a second sale', () => {
  it('delivering it changes no customer counter, issues no loyalty code and is not a delivery in the reports', async () => {
    const p = await makeProduct({ stock: 10, priceCents: 4000 });
    const x = await place([lineOf(p)]);
    await deliver(x.orderId);
    const item = (await detail(x.orderId)).items[0];
    const before = await customerOf(x.customerId);
    const codesBefore = (await db.selectFrom('promo_codes').select('id').execute()).length;
    const r = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'exchange', items: [{ orderItemId: item.id, qty: 1 }], replacement: [lineOf(p, 1, 1)] });
    const exId = r.body.replacementOrderId as number;
    await move(exId, 'shipped').expect(200);
    const d = await move(exId, 'delivered');
    expect(d.status).toBe(200);
    expect(d.body.issuedCodes).toEqual([]);
    const after = await customerOf(x.customerId);
    expect(after.delivered_count).toBe(before.delivered_count);
    expect(after.total_spent_cents).toBe(before.total_spent_cents);
    expect((await db.selectFrom('promo_codes').select('id').execute()).length).toBe(codesBefore);
    const sales = (await owner.get(`/reports/sales?from=${today()}&to=${today()}`)).body;
    expect(sales.totals.delivered).toBe(1); // the original order only
  });
});

describe('P1.5 returns lower revenue, on the day of the return', () => {
  async function hundredDollarOrder() {
    const a = await makeProduct({ stock: 10, priceCents: 4000, title: 'Forty' });
    const b = await makeProduct({ stock: 10, priceCents: 6000, title: 'Sixty' });
    const x = await place([lineOf(a), lineOf(b)]);
    await deliver(x.orderId);
    const items = (await detail(x.orderId)).items as Array<{ id: number; product_id: number }>;
    return { a, b, x, A: items.find((i) => i.product_id === a.productId)!, B: items.find((i) => i.product_id === b.productId)! };
  }
  const overview = async () => (await owner.get('/reports/overview')).body;
  const byProduct = async () => (await owner.get(`/reports/by-product?from=${today()}&to=${today()}`)).body.rows as Array<{ title: string; revenue: number; qty: number }>;

  it('a $100 order with $40 returned shows $60 net: overview, by product, customer total; a full return shows $0', async () => {
    const { x, A, B } = await hundredDollarOrder();
    expect((await overview()).salesCents).toBe(10000);
    const r = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: A.id, qty: 1 }] });
    expect(r.body).toMatchObject({ orderStatus: 'delivered', refundCents: 4000 });
    const o = await overview();
    expect(o.salesCents).toBe(6000);
    expect(o.refundsCents).toBe(4000);
    const rows = await byProduct();
    expect(rows.find((p) => p.title === 'Forty')).toMatchObject({ revenue: 0, qty: 0 });
    expect(rows.find((p) => p.title === 'Sixty')).toMatchObject({ revenue: 6000, qty: 1 });
    expect((await customerOf(x.customerId)).total_spent_cents).toBe(6000);
    expect((await detail(x.orderId)).returns[0]).toMatchObject({ refund_cents: 4000 });

    const full = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: B.id, qty: 1 }] });
    expect(full.body).toMatchObject({ orderStatus: 'returned', refundCents: 6000 });
    expect((await overview()).salesCents).toBe(0);
    expect((await byProduct()).every((p) => p.revenue === 0 && p.qty === 0)).toBe(true);
    expect((await customerOf(x.customerId)).total_spent_cents).toBe(0);
    expect((await customerOf(x.customerId)).delivered_count).toBe(0);
  });

  it('the refund is taken off on the day of the return, not the day of the order; the roll-up agrees', async () => {
    const { x, A } = await hundredDollarOrder();
    const threeDaysAgo = new Date(Date.now() - 3 * 86400_000);
    await db.updateTable('orders').set({ placed_at: threeDaysAgo }).where('id', '=', x.orderId).execute();
    await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: A.id, qty: 1 }] }).expect(201);
    const from = addDays(today(), -4);
    const series = async () => ((await owner.get(`/reports/sales?from=${from}&to=${today()}`)).body.rows as Array<{ day: string; net_cents: number; refund_cents: number }>);
    const live = await series();
    const orderDay = localDay(threeDaysAgo, 'Asia/Beirut');
    expect(live.find((d) => d.day === orderDay)).toMatchObject({ net_cents: 10000, refund_cents: 0 });
    expect(live.find((d) => d.day === today())).toMatchObject({ net_cents: -4000, refund_cents: 4000 });
    expect((await owner.get(`/reports/sales?from=${from}&to=${today()}`)).body.totals).toMatchObject({ net: 6000, refunds: 4000 });
    await rollUp(from, addDays(today(), 1));
    const stored = await series();
    expect(stored.map((d) => [d.day, d.net_cents, d.refund_cents])).toEqual(live.map((d) => [d.day, d.net_cents, d.refund_cents]));
    // by product over the whole range is net, whichever day each side landed on
    const rows = ((await owner.get(`/reports/by-product?from=${from}&to=${today()}`)).body.rows as Array<{ title: string; revenue: number }>);
    expect(rows.find((p) => p.title === 'Forty')!.revenue).toBe(0);
  });

  it('promotion sales and the promotions list are net of returns; a code and delivery fee are shared out so the order refunds what was paid', async () => {
    const a = await makeProduct({ stock: 10, priceCents: 4000, title: 'Half price' });
    const b = await makeProduct({ stock: 10, priceCents: 6000, title: 'Full price' });
    const promo = await owner.post('/promotions', { name: 'Half off', kind: 'percent', value: 50, target: 'products', productIds: [a.productId], startsAt: new Date(Date.now() - 3600_000).toISOString() });
    expect(promo.status).toBe(201);
    await db.insertInto('promo_codes').values({ code: 'TENOFF-1', kind: 'fixed', value: 800, max_uses: 5 }).execute();
    const x = await place([lineOf(a), lineOf(b)], { code: 'TENOFF-1', fee: 400 });
    // goods 2000 + 6000 = 8000, code -800, delivery 400
    expect((await detail(x.orderId)).total_cents).toBe(7600);
    await deliver(x.orderId);
    const items = (await detail(x.orderId)).items as Array<{ id: number; product_id: number }>;
    const A = items.find((i) => i.product_id === a.productId)!;
    const B = items.find((i) => i.product_id === b.productId)!;
    const promoRow = async () => ((await owner.get(`/reports/promotions?from=${today()}&to=${today()}`)).body.rows as Array<{ name: string; sales_cents: number; units: number }>).find((r) => r.name === 'Half off')!;
    expect(await promoRow()).toMatchObject({ sales_cents: 2000, units: 1 });
    const first = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: A.id, qty: 1 }] });
    // 2000 of 8000 goods, less its 10% share of the code: 1800
    expect(first.body.refundCents).toBe(1800);
    expect(await promoRow()).toMatchObject({ sales_cents: 0, units: 0 });
    const listed = (await owner.get('/promotions')).body.items.find((p: { name: string }) => p.name === 'Half off');
    expect(listed.sales_cents).toBe(0);
    const last = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: B.id, qty: 1 }] });
    expect(last.body.orderStatus).toBe('returned');
    // 5400 for the goods and the 400 delivery: everything the customer paid comes back, exactly
    expect(first.body.refundCents + last.body.refundCents).toBe(7600);
    expect((await customerOf(x.customerId)).total_spent_cents).toBe(0);
  });

  it('a damaged item is refunded but not put back on the shelf', async () => {
    const p = await makeProduct({ stock: 10, priceCents: 4000 });
    const x = await place([lineOf(p, 2)]);
    await deliver(x.orderId);
    const item = (await detail(x.orderId)).items[0];
    const s = () => stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id);
    expect(await s()).toMatchObject({ on_hand: 8 });
    const r = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: item.id, qty: 1, restock: false }] });
    expect(r.body.refundCents).toBe(4000);
    expect(await s()).toMatchObject({ on_hand: 8 });
    const d = (await detail(x.orderId)).returns[0].items[0];
    expect(d).toMatchObject({ qty: 1, size: 'S', colour: 'Sand', backToStock: false, restocked: false, refund_cents: 4000 });
  });

  it('migration backfill: refunds of earlier returns are filled from the lines paid', async () => {
    const a = await makeProduct({ stock: 10, priceCents: 4000 });
    const b = await makeProduct({ stock: 10, priceCents: 6000 });
    const x = await place([lineOf(a), lineOf(b)]);
    await deliver(x.orderId);
    const items = (await detail(x.orderId)).items as Array<{ id: number; product_id: number }>;
    const A = items.find((i) => i.product_id === a.productId)!;
    // a return as the old code stored it: no refund yet
    const r = await db.insertInto('returns').values({ order_id: x.orderId, kind: 'return' }).executeTakeFirstOrThrow();
    await db.insertInto('return_items').values({ return_id: Number(r.insertId), order_item_id: A.id, qty: 1, restocked: 1 }).execute();
    // the statements of db/migrations/0013_return_refunds.sql for return items and returns
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { DB_DIR } = await import('../src/db/migrate.ts');
    const sqlText = await readFile(join(DB_DIR, 'migrations', '0013_return_refunds.sql'), 'utf8');
    const statements = sqlText.split(/;\s*\n/).filter((s) => /^\s*UPDATE (return_items|returns) /m.test(s.replace(/^(--.*\n)+/gm, '')));
    expect(statements.length).toBe(4);
    for (const st of statements) await rootQuery(st.replace(/^(--.*\n)+/gm, ''));
    const ri = await db.selectFrom('return_items').select(['refund_cents', 'line_cents']).where('return_id', '=', Number(r.insertId)).executeTakeFirstOrThrow();
    expect(ri).toEqual({ refund_cents: 4000, line_cents: 4000 });
    expect((await db.selectFrom('returns').select('refund_cents').where('id', '=', Number(r.insertId)).executeTakeFirstOrThrow()).refund_cents).toBe(4000);
  });
});

describe('P1.6 customers are counted once over the range', () => {
  it('one customer with orders on five days counts as one; cancelled orders count for nobody', async () => {
    const p = await makeProduct({ stock: 50 });
    const phone = newPhone();
    for (let d = 0; d < 5; d++) {
      const x = await place([lineOf(p)], { phone });
      await db.updateTable('orders').set({ placed_at: new Date(Date.now() - d * 86400_000) }).where('id', '=', x.orderId).execute();
    }
    const c = await place([lineOf(p)]);
    await move(c.orderId, 'cancelled', { reason: 'test' }).expect(200);
    const from = addDays(today(), -6);
    const r = (await owner.get(`/reports/sales?from=${from}&to=${today()}`)).body;
    expect(r.customers).toEqual({ new: 1, returning: 0 });
    const o = (await owner.get('/reports/overview')).body;
    expect(o.customers.new + o.customers.returning).toBe(1);
    expect((await owner.get(`/reports/returning-customers?from=${from}&to=${today()}`)).body.customers).toEqual({ new: 1, returning: 0 });
  });
});

describe('P1.7 returns cannot count a line twice', () => {
  it('adds a repeated line up before checking it, and shows what has already come back', async () => {
    const p = await makeProduct({ stock: 10, priceCents: 4000 });
    const x = await place([lineOf(p, 3)]);
    await deliver(x.orderId);
    const item = (await detail(x.orderId)).items[0];
    expect(item.returnedQty).toBe(0);
    const stockNow = () => stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id);
    const before = (await stockNow()).on_hand;
    const tooMany = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: item.id, qty: 2 }, { orderItemId: item.id, qty: 2 }] });
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.error.code).toBe('too_many');
    const mixed = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: item.id, qty: 1, restock: true }, { orderItemId: item.id, qty: 1, restock: false }] });
    expect(mixed.body.error.code).toBe('duplicate_line');
    expect((await stockNow()).on_hand).toBe(before); // nothing was put back
    const ok = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: item.id, qty: 1 }, { orderItemId: item.id, qty: 1 }] });
    expect(ok.status).toBe(201);
    expect((await stockNow()).on_hand).toBe(before + 2); // two units, once
    expect(await db.selectFrom('return_items').select('qty').where('return_id', '=', ok.body.returnId).execute()).toEqual([{ qty: 2 }]);
    const d = await detail(x.orderId);
    expect(d.items[0].returnedQty).toBe(2);
    expect((await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', items: [{ orderItemId: item.id, qty: 2 }] })).body.error.code).toBe('too_many');
  });
});

describe('P1.8 and P1.9 editing an order', () => {
  async function orderWithOrphan() {
    const a = await makeProduct({ stock: 10, priceCents: 4000, colours: ['Sand', 'Navy'] });
    const b = await makeProduct({ stock: 10, priceCents: 3000 });
    const x = await place([lineOf(a), lineOf(b)], { fee: 400 });
    const items = (await detail(x.orderId)).items as Array<{ id: number; product_id: number }>;
    const A = items.find((i) => i.product_id === a.productId)!;
    const B = items.find((i) => i.product_id === b.productId)!;
    // the colour of line A is deleted: its stock rows go with it and the line keeps the colour's name
    await rootQuery('DELETE FROM stock WHERE colour_id = ?', [a.colours[0]!.id]);
    await rootQuery('DELETE FROM colours WHERE id = ?', [a.colours[0]!.id]);
    return { a, b, x, A, B };
  }

  it('a line that cannot be re-priced stays as it is, with its price, while another line is edited', async () => {
    const { b, x, A, B } = await orderWithOrphan();
    expect((await detail(x.orderId)).items.find((i: { id: number }) => i.id === A.id).colour_id).toBeNull();
    const r = await owner.patch(`/orders/${x.orderId}`, { items: [{ orderItemId: B.id, ...lineOf(b, 2) }] });
    expect(r.status).toBe(200);
    expect(r.body.keptLineIds).toEqual([A.id]);
    const lines = r.body.items as Array<{ id: number; unit_price_cents: number; qty: number; colour_snapshot: string }>;
    expect(lines).toHaveLength(2);
    expect(lines.find((l) => l.id === A.id)).toMatchObject({ unit_price_cents: 4000, qty: 1, colour_snapshot: 'Sand' });
    expect(r.body).toMatchObject({ subtotal_cents: 4000 + 6000, total_cents: 4000 + 6000 + 400 });
  });

  it('remove takes the orphan line off, with or without new items', async () => {
    const { x, A } = await orderWithOrphan();
    const r = await owner.patch(`/orders/${x.orderId}`, { remove: [A.id] });
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body).toMatchObject({ subtotal_cents: 3000, total_cents: 3400 });
    expect((await owner.patch(`/orders/${x.orderId}`, { remove: [999999] })).body.error.code).toBe('bad_line');
  });

  it('sending the orphan line back as an item is refused', async () => {
    const { a, x, A } = await orderWithOrphan();
    const r = await owner.patch(`/orders/${x.orderId}`, { items: [{ orderItemId: A.id, ...lineOf(a, 1, 0), colourId: a.colours[1]!.id }] });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('orphan_line');
  });

  it('a dry run reports the new total and the code that would go, and saves nothing; the real edit says so too', async () => {
    const p = await makeProduct({ stock: 10, priceCents: 4000 });
    await db.insertInto('promo_codes').values({ code: 'SAVE10', kind: 'fixed', value: 1000 }).execute();
    const x = await place([lineOf(p, 2)], { code: 'SAVE10', fee: 400 });
    expect((await detail(x.orderId)).total_cents).toBe(7400);
    const row = () => db.selectFrom('promo_codes').select(['used_count', 'status']).where('code', '=', 'SAVE10').executeTakeFirstOrThrow();
    expect((await row()).used_count).toBe(1);
    await db.updateTable('promo_codes').set({ expires_at: new Date(Date.now() - 1000) }).where('code', '=', 'SAVE10').execute();
    const dry = await owner.patch(`/orders/${x.orderId}`, { dryRun: true, items: [lineOf(p, 2)] });
    expect(dry.status).toBe(200);
    expect(dry.body).toMatchObject({ dryRun: true, previousTotalCents: 7400, totalCents: 8400, codeRemoved: { code: 'SAVE10', reasonCode: 'expired', reason: 'This code has expired.' } });
    // nothing changed
    expect((await detail(x.orderId)).total_cents).toBe(7400);
    expect((await detail(x.orderId)).code).toBe('SAVE10');
    expect((await row()).used_count).toBe(1);
    expect(await stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id)).toMatchObject({ reserved: 2 });
    const real = await owner.patch(`/orders/${x.orderId}`, { items: [lineOf(p, 2)] });
    expect(real.body).toMatchObject({ total_cents: 8400, code: null, codeRemoved: { code: 'SAVE10', reasonCode: 'expired' } });
    expect((await row()).used_count).toBe(0);
    // an edit that keeps the code says nothing was removed
    const q = await place([lineOf(p, 1)]);
    expect((await owner.patch(`/orders/${q.orderId}`, { dryRun: true, items: [lineOf(p, 2)] })).body.codeRemoved).toBeNull();
  });

  it('the list carries updated_at for the board, and a stale move gets stale_record', async () => {
    const p = await makeProduct({ stock: 10 });
    const x = await place([lineOf(p)]);
    const row = (await owner.get('/orders')).body.items.find((o: { id: number }) => o.id === x.orderId);
    expect(new Date(row.updated_at).getTime()).toBeGreaterThan(0);
    const stale = await owner.agent.post(`/api/v1/admin/orders/${x.orderId}/status`).set({ 'X-Requested-With': 'adlouni-admin', 'If-Match': 'W/"1"' }).send({ to: 'confirmed' });
    expect(stale.body.error.code).toBe('stale_record');
    const fresh = await owner.agent.post(`/api/v1/admin/orders/${x.orderId}/status`).set({ 'X-Requested-With': 'adlouni-admin', 'If-Match': `W/"${new Date(row.updated_at).getTime()}"` }).send({ to: 'confirmed' });
    expect(fresh.status).toBe(200);
  });
});

describe('P1.10 a refused order gives its promo code back', () => {
  it('voids the redemption and the use, so a single-use code works again; a returned order keeps its code', async () => {
    await db.insertInto('promo_codes').values({ code: 'ONCE-REFUSE', kind: 'fixed', value: 500, max_uses: 1 }).execute();
    const p = await makeProduct({ stock: 10 });
    const x = await place([lineOf(p)], { code: 'ONCE-REFUSE' });
    await move(x.orderId, 'confirmed').expect(200);
    await move(x.orderId, 'shipped').expect(200);
    await move(x.orderId, 'refused', { reason: 'Not at home' }).expect(200);
    const c = await db.selectFrom('promo_codes').select('used_count').where('code', '=', 'ONCE-REFUSE').executeTakeFirstOrThrow();
    expect(c.used_count).toBe(0);
    expect((await db.selectFrom('code_redemptions').select('voided_at').executeTakeFirstOrThrow()).voided_at).toBeTruthy();
    const again = await place([lineOf(p)], { code: 'ONCE-REFUSE' });
    expect(again.orderId).toBeGreaterThan(x.orderId);

    // delivered then fully returned: the code stays used
    await deliver(again.orderId);
    const item = (await detail(again.orderId)).items[0];
    await owner.post(`/orders/${again.orderId}/returns`, { kind: 'return', items: [{ orderItemId: item.id, qty: 1 }] }).expect(201);
    expect((await db.selectFrom('promo_codes').select('used_count').where('code', '=', 'ONCE-REFUSE').executeTakeFirstOrThrow()).used_count).toBe(1);
  });
});

describe('P4.4 the same replacement picked twice', () => {
  it('is merged into one line instead of failing', async () => {
    const p = await makeProduct({ stock: 10, priceCents: 4000 });
    const x = await place([lineOf(p, 2)]);
    await deliver(x.orderId);
    const item = (await detail(x.orderId)).items[0];
    const swap = lineOf(p, 1, 1);
    const r = await owner.post(`/orders/${x.orderId}/returns`, { kind: 'exchange', items: [{ orderItemId: item.id, qty: 2 }], replacement: [swap, swap] });
    expect(r.status).toBe(201);
    const lines = await db.selectFrom('order_items').select(['qty', 'size_id']).where('order_id', '=', r.body.replacementOrderId).execute();
    expect(lines).toEqual([{ qty: 2, size_id: swap.sizeId }]);
    expect(await stockOf(p.productId, swap.colourId, swap.sizeId)).toMatchObject({ reserved: 2 });
  });
});

describe('P4.5 what each return took back', () => {
  it('lists its items with quantity, size, colour, back in stock or not, and the refund', async () => {
    const p = await makeProduct({ stock: 10, priceCents: 4000, colours: ['Olive'] });
    const x = await place([lineOf(p, 2, 1)]);
    await deliver(x.orderId);
    const item = (await detail(x.orderId)).items[0];
    await owner.post(`/orders/${x.orderId}/returns`, { kind: 'return', reason: 'Loose thread', items: [{ orderItemId: item.id, qty: 1, restock: false }] }).expect(201);
    const ret = (await detail(x.orderId)).returns[0];
    expect(ret).toMatchObject({ kind: 'return', reason: 'Loose thread', refund_cents: 4000 });
    expect(ret.items).toEqual([{ order_item_id: item.id, title: p.title, colour: 'Olive', size: 'M', qty: 1, restocked: false, backToStock: false, refund_cents: 4000 }]);
  });
});

describe('P4.8 and P4.9 codes past their expiry', () => {
  async function expiredCode(extra: object = {}) {
    await db.insertInto('customers').values({ phone: '+96171000111', name: 'Rana Haddad' }).ignore().execute();
    const staff = await db.selectFrom('customers').select('id').where('phone', '=', '+96171000111').executeTakeFirstOrThrow();
    const r = await db.insertInto('promo_codes').values({ code: 'OLD-CODE1', kind: 'percent', value: 10, phone: '+96171000111', customer_id: staff.id, expires_at: new Date(Date.now() - 86400_000), source: 'manual', ...extra }).executeTakeFirstOrThrow();
    return { id: Number(r.insertId), customerId: staff.id };
  }

  it('shows them as expired everywhere and refuses to send them', async () => {
    const c = await expiredCode(); // stored as active: the nightly job has not run
    expect((await owner.get('/codes?q=OLD-CODE')).body.items[0].status).toBe('expired');
    expect((await owner.get(`/customers/${c.customerId}`)).body.codes[0].status).toBe('expired');
    const send = await owner.post(`/codes/${c.id}/send`);
    expect(send.status).toBe(422);
    expect(send.body.error.code).toBe('code_expired');
    expect((await owner.post(`/codes/${c.id}/email`)).body.error.code).toBe('code_expired');
    const off = await expiredCode({ code: 'OFF-CODE12', status: 'disabled', expires_at: null });
    expect((await owner.post(`/codes/${off.id}/send`)).body.error.code).toBe('code_inactive');
    const live = await expiredCode({ code: 'LIVE-CODE1', expires_at: new Date(Date.now() + 86400_000) });
    expect((await owner.post(`/codes/${live.id}/send`)).status).toBe(200);
  });

  it('a future expiry brings an expired code back; a disabled code stays disabled', async () => {
    const c = await expiredCode({ status: 'expired' });
    const extended = await owner.patch(`/codes/${c.id}`, { expiresAt: new Date(Date.now() + 7 * 86400_000).toISOString() });
    expect(extended.status).toBe(200);
    expect(extended.body.status).toBe('active');
    expect((await owner.post(`/codes/${c.id}/send`)).status).toBe(200);
    const d = await expiredCode({ code: 'DIS-CODE12', status: 'disabled' });
    expect((await owner.patch(`/codes/${d.id}`, { expiresAt: new Date(Date.now() + 86400_000).toISOString() })).body.status).toBe('disabled');
    // a date still in the past does not bring it back
    const e = await expiredCode({ code: 'PAST-CODE1', status: 'expired' });
    expect((await owner.patch(`/codes/${e.id}`, { expiresAt: new Date(Date.now() - 3600_000).toISOString() })).body.status).toBe('expired');
  });
});

describe('P4.10 free delivery ignores the category target', () => {
  it('creates a free delivery code even with "categories" chosen and none picked, and stores it for the whole order', async () => {
    const r = await owner.post('/codes', { kind: 'free_delivery', appliesTo: 'categories', categoryIds: [] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ kind: 'free_delivery', applies_to: 'order', value: 0 });
    const cat = await makeProduct({ category: 'Shirts' });
    const bulk = await owner.post('/codes/bulk', { kind: 'free_delivery', appliesTo: 'categories', categoryIds: [cat.categoryId], prefix: 'FREE', count: 3 });
    expect(bulk.status).toBe(201);
    expect((await db.selectFrom('promo_code_categories').select('code_id').execute())).toHaveLength(0);
    expect((await db.selectFrom('promo_codes').select('applies_to').where('code', 'like', 'FREE-%').execute()).every((c) => c.applies_to === 'order')).toBe(true);
    // other kinds still need a category when they target categories
    expect((await owner.post('/codes', { kind: 'percent', value: 10, appliesTo: 'categories', categoryIds: [] })).body.error.code).toBe('targets_required');
  });
});

describe('P4.16 an amount off each item can make products free', () => {
  it('the preview counts the free products and names the cheapest; saving only warns', async () => {
    const cheap = await makeProduct({ title: 'Socks', priceCents: 1500 });
    await makeProduct({ title: 'Jacket', priceCents: 9000 });
    const body = { name: 'Big off', kind: 'fixed', value: 2000, target: 'store', startsAt: new Date(Date.now() + 3600_000).toISOString() };
    const prev = await owner.post('/promotions/preview', body);
    expect(prev.status).toBe(200);
    expect(prev.body).toMatchObject({ freeCount: 1, freeProducts: ['Socks'], cheapest: { title: 'Socks', priceCents: 1500 } });
    expect(prev.body.warning).toMatch(/Socks/);
    const saved = await owner.post('/promotions', body);
    expect(saved.status).toBe(201);
    expect(saved.body.warning).toMatch(/free/);
    const fine = await owner.post('/promotions/preview', { ...body, value: 500 });
    expect(fine.body).toMatchObject({ freeCount: 0, warning: null });
    const ok = await owner.post('/promotions', { ...body, name: 'Small off', value: 500 });
    expect(ok.body.warning).toBeNull();
    const patched = await owner.patch(`/promotions/${ok.body.id}`, { value: 1500 });
    expect(patched.status).toBe(200);
    expect(patched.body.warning).toMatch(/Socks/);
    void cheap;
  });
});

describe('permissions: a staff member without orders access cannot reach the new edit options', () => {
  it('still needs orders: edit', async () => {
    const s = await createStaff('viewer@x.test', { orders: 'view' });
    const v = await login(s.email, s.password);
    const p = await makeProduct({ stock: 5 });
    const x = await place([lineOf(p)]);
    expect((await v.patch(`/orders/${x.orderId}`, { dryRun: true, items: [lineOf(p, 2)] })).status).toBe(403);
  });
});
