import mysql from 'mysql2/promise';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { jobs, runLocked } from '../src/jobs/index.ts';
import { localDay } from '../src/lib/time.ts';
import { computeDay, computeDays, rollUp } from '../src/services/reports.ts';
import { login, makeArea, makeProduct, newPhone, order, resetDb, rootQuery, type Admin } from './helpers.ts';

let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

async function someOrders(n: number) {
  const p = await makeProduct({ stock: 500, priceCents: 2500 });
  const areaId = await makeArea('Downtown', 400);
  const numbers: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await order({ phone: newPhone(), areaId, items: [{ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[i % 3]!.id, qty: 1 + (i % 2) }] });
    numbers.push(r.body.number);
  }
  return { p, numbers };
}

describe('reports', () => {
  it('roll-up totals equal a direct count from orders, past days and today', async () => {
    const { numbers } = await someOrders(12);
    // spread orders over three past days and today, and cancel one
    const ids = (await db.selectFrom('orders').select('id').orderBy('id').execute()).map((o) => o.id);
    for (const [i, id] of ids.entries()) {
      const daysAgo = i % 4;
      await rootQuery('UPDATE orders SET placed_at = DATE_SUB(placed_at, INTERVAL ? DAY) WHERE id = ?', [daysAgo, id]);
    }
    await owner.post(`/orders/${ids[0]}/status`, { to: 'cancelled', reason: 'test' }).expect(200);
    const tz = 'Asia/Beirut';
    const today = localDay(new Date(), tz);
    const from = localDay(new Date(Date.now() - 4 * 86400_000), tz);
    await rollUp(from, today); // past days into report_daily; today stays live
    const r = await owner.get(`/reports/sales?from=${from}&to=${today}`);
    expect(r.status).toBe(200);
    const direct = (await rootQuery("SELECT COUNT(*) n, SUM(total_cents) s FROM orders WHERE status NOT IN ('cancelled','refused')"))[0]!;
    expect(r.body.totals.orders).toBe(Number(direct.n));
    expect(r.body.totals.net).toBe(Number(direct.s));
    expect(r.body.totals.cancelled).toBe(1);
    const stored = await rootQuery('SELECT COUNT(*) n FROM report_daily');
    expect(Number(stored[0]!.n)).toBeGreaterThan(0);
    const byProduct = await owner.get(`/reports/by-product?from=${from}&to=${today}`);
    const units = (await rootQuery("SELECT SUM(i.qty) q FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.status <> 'cancelled'"))[0]!;
    expect(byProduct.body.rows[0].qty).toBe(Number(units.q));
    expect(numbers).toHaveLength(12);
  });

  it('days missing from the roll-up are computed in one batch with the same totals as one by one', async () => {
    await someOrders(16);
    const ids = (await db.selectFrom('orders').select('id').orderBy('id').execute()).map((o) => o.id);
    for (const [i, id] of ids.entries()) await rootQuery('UPDATE orders SET placed_at = DATE_SUB(placed_at, INTERVAL ? DAY) WHERE id = ?', [i % 5, id]);
    await owner.post(`/orders/${ids[0]}/status`, { to: 'cancelled', reason: 'test' }).expect(200);
    await owner.post(`/orders/${ids[1]}/status`, { to: 'confirmed' }).expect(200);
    await owner.post(`/orders/${ids[1]}/status`, { to: 'shipped' }).expect(200);
    await owner.post(`/orders/${ids[1]}/status`, { to: 'delivered' }).expect(200);
    await owner.post(`/orders/${ids[2]}/status`, { to: 'confirmed' }).expect(200);
    await owner.post(`/orders/${ids[2]}/status`, { to: 'shipped' }).expect(200);
    await owner.post(`/orders/${ids[2]}/status`, { to: 'refused', reason: 'test' }).expect(200);
    const tz = 'Asia/Beirut';
    const days = Array.from({ length: 7 }, (_, i) => localDay(new Date(Date.now() - (6 - i) * 86400_000), tz));
    const one = [];
    for (const d of days) one.push(await computeDay(db, d, tz));
    expect(await computeDays(db, days, tz)).toEqual(one);
    // and through the API with nothing rolled up: every day live
    const r = await owner.get(`/reports/sales?from=${days[0]}&to=${days.at(-1)}`).expect(200);
    const direct = (await rootQuery("SELECT COUNT(*) n, SUM(total_cents) s FROM orders WHERE status NOT IN ('cancelled','refused')"))[0]!;
    expect(r.body.totals.orders).toBe(Number(direct.n));
    expect(r.body.totals.net).toBe(Number(direct.s));
    expect(r.body.totals).toMatchObject({ cancelled: 1, refused: 1, delivered: 1 });
  });

  it('overview figures and CSV export', async () => {
    await someOrders(3);
    const o = await owner.get('/reports/overview');
    expect(o.body).toMatchObject({ orders: 3, waitingConfirmation: 3 });
    expect(o.body.salesByDay.at(-1).orders).toBe(3);
    expect(o.body.topProducts).toHaveLength(1);
    const csv = await owner.get('/reports/sizes-colours?format=csv');
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text.split('\n')[0]).toBe('size,colour,qty,revenue');
    expect((await owner.get('/reports/sales?from=2026-12-10&to=2026-12-01')).body.error.code).toBe('bad_range');
  });
});

describe('scheduled jobs', () => {
  it('only one of several workers runs a job at the same moment', async () => {
    // never two at once, however slow the machine: count overlapping runs
    let running = 0;
    let most = 0;
    const work = () =>
      runLocked('test_job', 5, async () => {
        most = Math.max(most, ++running);
        await new Promise((r) => setTimeout(r, 300));
        running--;
      });
    const results = await Promise.all(Array.from({ length: 6 }, work));
    expect(results.filter(Boolean).length).toBeGreaterThanOrEqual(1);
    expect(most).toBe(1);

    // every attempt made while a run holds the lease is refused
    let release!: () => void;
    let started!: () => void;
    const inside = new Promise<void>((r) => (started = r));
    const holder = runLocked('test_job', 5, () => {
      started();
      return new Promise<void>((r) => (release = r));
    });
    await inside;
    expect(await Promise.all(Array.from({ length: 5 }, work))).toEqual([false, false, false, false, false]);
    release();
    expect(await holder).toBe(true);
    expect(await work()).toBe(true); // the lease is released when the job ends
  });

  it('expires codes past their date and cleans up expired sessions', async () => {
    await db.insertInto('promo_codes').values([
      { code: 'OLD-0001', kind: 'percent', value: 10, expires_at: new Date(Date.now() - 1000) },
      { code: 'NEW-0001', kind: 'percent', value: 10, expires_at: new Date(Date.now() + 86400_000) },
    ]).execute();
    expect(await jobs.expireCodes()).toBe(1);
    expect((await db.selectFrom('promo_codes').select('status').where('code', '=', 'OLD-0001').executeTakeFirstOrThrow()).status).toBe('expired');
    await rootQuery('UPDATE sessions SET expires_at = DATE_SUB(NOW(), INTERVAL 1 DAY)');
    await jobs.cleanup();
    expect(Number((await rootQuery('SELECT COUNT(*) n FROM sessions'))[0]!.n)).toBe(0);
  });
});

describe('database users enforce their roles (as the API connects)', () => {
  // the same server this run's API uses (TEST_DB_PORT may point it away from 33062)
  const port = Number(new URL(process.env.DATABASE_URL!).port);
  // database and user names follow the run's settings (npm run test:ampps uses its own)
  const prefix = process.env.TEST_DB_USER_PREFIX ?? 'adlouni';
  const connect = (user: string, pw: string) => mysql.createConnection({ host: '127.0.0.1', port, user: user.replace(/^adlouni_/, `${prefix}_`), password: pw, database: process.env.TEST_DB_NAME ?? 'adlouni' });
  const refused = async (c: mysql.Connection, q: string) => {
    try {
      await c.query(q);
      return false;
    } catch (e) {
      return [1142, 1143, 1227].includes((e as { errno: number }).errno);
    }
  };

  it('the application user cannot delete history or change the schema', async () => {
    await someOrders(1);
    const c = await connect('adlouni_api', 'test_api_pw');
    expect(await refused(c, 'DELETE FROM orders')).toBe(true);
    expect(await refused(c, 'DELETE FROM customers')).toBe(true);
    expect(await refused(c, "UPDATE activity_log SET action = 'x'")).toBe(true);
    expect(await refused(c, 'DELETE FROM order_status_history')).toBe(true);
    expect(await refused(c, "UPDATE code_redemptions SET phone = 'x'")).toBe(true);
    expect(await refused(c, 'DROP TABLE job_locks')).toBe(true);
    expect(await refused(c, 'ALTER TABLE orders ADD COLUMN x INT')).toBe(true);
    await c.end();
  });

  it('the read-only user reads business data but no secrets, and writes nothing', async () => {
    const c = await connect('adlouni_ai_ro', 'test_ro_pw');
    const [rows] = await c.query('SELECT id, name, role FROM staff');
    expect((rows as unknown[]).length).toBe(1);
    expect(await refused(c, 'SELECT password_hash FROM staff')).toBe(true);
    expect(await refused(c, 'SELECT email FROM staff')).toBe(true);
    expect(await refused(c, 'SELECT * FROM sessions')).toBe(true);
    expect(await refused(c, 'SELECT * FROM password_resets')).toBe(true);
    expect(await refused(c, 'SELECT * FROM assistant_messages')).toBe(true);
    expect(await refused(c, 'UPDATE products SET price_cents = 1')).toBe(true);
    expect(await refused(c, "INSERT INTO promo_codes (code, kind, value) VALUES ('HACK-0001','fixed',1)")).toBe(true);
    await c.end();
  });

  it('check constraints refuse impossible money and stock values even from the app user', async () => {
    const p = await makeProduct({ stock: 2 });
    await expect(db.updateTable('stock').set({ reserved: 5 }).where('product_id', '=', p.productId).execute()).rejects.toMatchObject({ errno: 3819 });
    await expect(db.updateTable('orders').set({ total_cents: 1 }).execute().then(async () => {
      // no orders yet: create one and try again
      await someOrders(1);
      return db.updateTable('orders').set({ total_cents: 1 }).execute();
    })).rejects.toMatchObject({ errno: 3819 });
  });
});
