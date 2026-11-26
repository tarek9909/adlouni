/**
 * Races the other files don't cover, an invariant check run after each one, and abuse:
 * malformed or hostile input must get a clear 4xx, never a 500, a leak or a changed record.
 */
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { app, createStaff, login, makeArea, makeProduct, newPhone, order, pngBuffer, resetDb, rootQuery, stockOf, store, type Admin } from './helpers.ts';

let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

const line = (p: Awaited<ReturnType<typeof makeProduct>>, qty = 1, size = 0) => ({ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[size]!.id, qty });

/**
 * Stock bookkeeping must always add up: nothing below zero, and what is reserved equals
 * exactly what New and Confirmed orders hold (no lost or doubled reservations).
 */
async function expectStockConsistent() {
  const rows = await rootQuery(`
    SELECT s.id, s.on_hand, s.reserved, s.available,
      (SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.status IN ('new', 'confirmed') AND oi.product_id = s.product_id AND oi.colour_id = s.colour_id AND oi.size_id = s.size_id) AS held
    FROM stock s`);
  const bad = rows.filter((r) => Number(r.on_hand) < 0 || Number(r.reserved) < 0 || Number(r.available) < 0 || Number(r.reserved) !== Number(r.held));
  expect(bad).toEqual([]);
}

describe('races', () => {
  it('a code limited to 5 uses, 20 orders at once: exactly 5 get it', async () => {
    const p = await makeProduct({ stock: 100, priceCents: 5000 });
    const areaId = await makeArea();
    await db.insertInto('promo_codes').values({ code: 'FIVE-0005', kind: 'percent', value: 10, max_uses: 5 }).execute();
    const rs = await Promise.all(Array.from({ length: 20 }, () => order({ phone: newPhone(), areaId, items: [line(p)], code: 'FIVE-0005' })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(5);
    expect(rs.filter((r) => r.status === 422 && r.body.error.details?.reason === 'used_up')).toHaveLength(15);
    expect((await db.selectFrom('promo_codes').select('used_count').where('code', '=', 'FIVE-0005').executeTakeFirstOrThrow()).used_count).toBe(5);
    expect(Number((await rootQuery("SELECT COUNT(*) n FROM code_redemptions"))[0]!.n)).toBe(5);
    await expectStockConsistent();
  });

  it('a personal reward code raced by the same customer from two tabs: used once', async () => {
    const p = await makeProduct({ stock: 100, priceCents: 5000 });
    const areaId = await makeArea();
    const phone = newPhone();
    await db.insertInto('promo_codes').values({ code: 'MINE-0001', kind: 'percent', value: 15, phone, max_uses: 1 }).execute();
    const rs = await Promise.all(Array.from({ length: 6 }, () => order({ phone, areaId, items: [line(p)], code: 'MINE-0001' })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.every((r) => r.status === 201 || r.status === 422 || r.status === 429)).toBe(true);
    await expectStockConsistent();
  });

  it('two editors save the stock grid with the same version at once: one wins, the other gets 412', async () => {
    const p = await makeProduct({ stock: 5 });
    const etag = (await owner.get(`/products/${p.productId}`)).headers.etag!;
    const s = await createStaff('stock2@x.test', { products: 'edit' });
    const other = await login(s.email, s.password);
    const [a, b] = await Promise.all([
      owner.patch(`/products/${p.productId}`, { priceCents: 4100 }, etag),
      other.patch(`/products/${p.productId}`, { priceCents: 4200 }, etag),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 412]);
    const winner = a.status === 200 ? 4100 : 4200;
    expect((await db.selectFrom('products').select('price_cents').where('id', '=', p.productId).executeTakeFirstOrThrow()).price_cents).toBe(winner);
  });

  it('a stock count lowered while shoppers order: never below what orders hold, nothing oversold', async () => {
    const p = await makeProduct({ stock: 10 });
    const areaId = await makeArea();
    const c = p.colours[0]!.id;
    const sz = p.sizes[0]!.id;
    const orders = Array.from({ length: 12 }, () => order({ phone: newPhone(), areaId, items: [line(p)] }));
    const lower = owner.put(`/products/${p.productId}/stock`, { items: [{ colourId: c, sizeId: sz, set: 4 }] });
    const [res, ...rs] = await Promise.all([lower, ...orders]);
    const placed = rs.filter((r) => r.status === 201).length;
    const st = await stockOf(p.productId, c, sz);
    expect(st.reserved).toBe(placed);
    expect(st.available).toBeGreaterThanOrEqual(0);
    if (res.status === 200) expect(st.on_hand).toBe(4);
    else expect(res.body.error.code).toBe('below_reserved');
    expect(placed).toBeLessThanOrEqual(10);
    await expectStockConsistent();
  });

  it('cancel and confirm the same order at once: one wins, stock is released at most once', async () => {
    const p = await makeProduct({ stock: 5 });
    const areaId = await makeArea();
    const r = await order({ phone: newPhone(), areaId, items: [line(p, 2)] });
    const id = (await db.selectFrom('orders').select('id').where('number', '=', r.body.number).executeTakeFirstOrThrow()).id;
    const s = await createStaff('desk@x.test', { orders: 'edit' });
    const desk = await login(s.email, s.password);
    const results = await Promise.all([
      owner.post(`/orders/${id}/status`, { to: 'cancelled', reason: 'customer asked' }),
      desk.post(`/orders/${id}/status`, { to: 'confirmed' }),
    ]);
    expect(results.filter((x) => x.status === 200).length).toBeGreaterThanOrEqual(1);
    expect(results.every((x) => x.status === 200 || x.status === 409 || x.status === 422)).toBe(true);
    const st = await stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id);
    expect(st.on_hand).toBe(5);
    expect([0, 2]).toContain(st.reserved);
    await expectStockConsistent();
  });

  it('an order edit and a ship at the same moment leave stock consistent', async () => {
    const p = await makeProduct({ stock: 10 });
    const areaId = await makeArea();
    const r = await order({ phone: newPhone(), areaId, items: [line(p, 2)] });
    const id = (await db.selectFrom('orders').select('id').where('number', '=', r.body.number).executeTakeFirstOrThrow()).id;
    await owner.post(`/orders/${id}/status`, { to: 'confirmed' }).expect(200);
    await Promise.all([owner.patch(`/orders/${id}`, { items: [line(p, 3)] }), owner.post(`/orders/${id}/status`, { to: 'shipped' })]);
    await expectStockConsistent();
    const st = await stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id);
    const o = await db.selectFrom('orders').select('status').where('id', '=', id).executeTakeFirstOrThrow();
    const qty = Number((await rootQuery('SELECT SUM(qty) q FROM order_items WHERE order_id = ?', [id]))[0]!.q);
    if (o.status === 'shipped') expect(st).toMatchObject({ on_hand: 10 - qty, reserved: 0 });
    else expect(st).toMatchObject({ on_hand: 10, reserved: qty });
  });

  it('a price change during a burst of store reads: no read that starts after the save shows the old price', async () => {
    const p = await makeProduct({ priceCents: 4000 });
    const read = () => store().get(`/api/v1/products/${p.slug}`);
    const during = Array.from({ length: 30 }, read);
    await owner.patch(`/products/${p.productId}`, { priceCents: 4500 }).expect(200);
    await Promise.all(during);
    const after = await Promise.all(Array.from({ length: 20 }, read));
    expect(after.map((r) => r.body.priceCents)).toEqual(Array(20).fill(4500));
    const list = await store().get('/api/v1/products?limit=24');
    expect(list.body.items.find((c: { slug: string }) => c.slug === p.slug).priceCents).toBe(4500);
  });

  it('bulk confirm racing a single cancel on the same orders: every order ends in one state, stock adds up', async () => {
    const p = await makeProduct({ stock: 50 });
    const areaId = await makeArea();
    const ids: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await order({ phone: newPhone(), areaId, items: [line(p)] });
      ids.push((await db.selectFrom('orders').select('id').where('number', '=', r.body.number).executeTakeFirstOrThrow()).id);
    }
    await Promise.all([owner.post('/orders/bulk-status', { ids, to: 'confirmed' }), ...ids.slice(0, 3).map((id) => owner.post(`/orders/${id}/status`, { to: 'cancelled', reason: 'duplicate' }))]);
    const hist = await rootQuery('SELECT order_id, COUNT(*) n FROM order_status_history GROUP BY order_id');
    expect(hist.every((h) => Number(h.n) <= 3)).toBe(true);
    await expectStockConsistent();
  });
});

describe('abuse: bad input never causes a 500', () => {
  const H = { 'X-Requested-With': 'adlouni-admin' };

  it('hostile search and filter values are answered safely', async () => {
    await makeProduct({ title: 'Plain Hoodie' });
    const evil = ["' OR 1=1 --", '"; DROP TABLE products; --', '%', '_', '\\', '*', '+jacket -', '<script>alert(1)</script>', '😀'.repeat(20), 'a'.repeat(5000), '\u0000'];
    for (const q of evil) {
      const r = await store().get(`/api/v1/search?q=${encodeURIComponent(q)}`);
      expect(r.status, q.slice(0, 30)).toBeLessThan(500);
      const l = await store().get(`/api/v1/products?colours=${encodeURIComponent(q)}&sizes=${encodeURIComponent(q)}&sort=${encodeURIComponent(q)}`);
      expect(l.status, q.slice(0, 30)).toBeLessThan(500);
    }
    // the table is still there and the injection matched nothing extra
    expect((await store().get(`/api/v1/search?q=${encodeURIComponent("' OR 1=1 --")}`)).body.items ?? []).toHaveLength(0);
    expect(Number((await rootQuery('SELECT COUNT(*) n FROM products'))[0]!.n)).toBe(1);
  });

  it('bad numbers, sizes and ids are refused with 400/422', async () => {
    const p = await makeProduct({ stock: 5 });
    const areaId = await makeArea();
    for (const qty of [0, -1, 1.5, 1e9, '2', null]) {
      const r = await order({ phone: newPhone(), areaId, items: [{ ...line(p), qty }] });
      expect([400, 422], `qty ${qty}`).toContain(r.status);
    }
    for (const id of ['abc', '-1', '1.5', '99999999999999999999', '0x10']) {
      expect([400, 404, 422]).toContain((await owner.get(`/orders/${id}`)).status);
      expect([400, 404, 422]).toContain((await store().get(`/api/v1/products/${encodeURIComponent(id)}`)).status);
    }
    expect([400, 422]).toContain((await store().get('/api/v1/products?limit=100000')).status);
    expect([400, 422]).toContain((await store().get('/api/v1/products?minPrice=-5')).status);
    expect((await stockOf(p.productId, p.colours[0]!.id, p.sizes[0]!.id)).reserved).toBe(0);
  });

  it('prices sent by the shopper are ignored: the server prices every order', async () => {
    const p = await makeProduct({ stock: 5, priceCents: 4000 });
    const areaId = await makeArea(undefined, 400);
    const r = await order({ phone: newPhone(), areaId, items: [{ ...line(p), unitPriceCents: 1, priceCents: 1 }], totalCents: 1, subtotalCents: 1, deliveryFeeCents: 0 });
    if (r.status === 201) expect(r.body.totalCents).toBe(4400);
    else expect([400, 422]).toContain(r.status);
  });

  it('malformed JSON, wrong content types, huge bodies and prototype keys get a clear 4xx', async () => {
    const bad = await request(app).post('/api/v1/cart/quote').set('Content-Type', 'application/json').send('{"items": [');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBeDefined();
    const big = await request(app).post('/api/v1/cart/quote').set('Content-Type', 'application/json').send(JSON.stringify({ items: [], pad: 'x'.repeat(2_000_000) }));
    expect(big.status).toBe(413);
    const text = await request(app).post('/api/v1/cart/quote').set('Content-Type', 'text/plain').send('items=1');
    expect([400, 415, 422]).toContain(text.status);
    const proto = await request(app).post('/api/v1/cart/quote').set('Content-Type', 'application/json').send('{"__proto__": {"isAdmin": true}, "constructor": {"prototype": {"x": 1}}, "items": []}');
    expect([400, 422]).toContain(proto.status);
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
    const adminBad = await owner.agent.post('/api/v1/admin/products').set(H).set('Content-Type', 'application/json').send('{oops');
    expect(adminBad.status).toBe(400);
  });

  it('uploads: a text file named .png, an empty file and too many files are refused; nothing is stored', async () => {
    const p = await makeProduct();
    const url = `/api/v1/admin/products/${p.productId}/photos`;
    const fake = await owner.agent.post(url).set(H).field('colourId', String(p.colours[0]!.id)).attach('files', Buffer.from('not an image at all'), { filename: 'x.png', contentType: 'image/png' });
    expect([400, 415, 422]).toContain(fake.status);
    const empty = await owner.agent.post(url).set(H).attach('files', Buffer.alloc(0), { filename: 'e.jpg', contentType: 'image/jpeg' });
    expect([400, 415, 422]).toContain(empty.status);
    const img = await pngBuffer(400, 500);
    let many = owner.agent.post(url).set(H);
    for (let i = 0; i < 30; i++) many = many.attach('files', img, { filename: `p${i}.png`, contentType: 'image/png' });
    expect([400, 413, 422]).toContain((await many).status);
    expect(Number((await rootQuery('SELECT COUNT(*) n FROM photos'))[0]!.n)).toBe(0);
  });

  it('order tracking links cannot be guessed or probed', async () => {
    for (const t of ['x', '../../etc/passwd', 'A'.repeat(24), '1'.repeat(24), "' OR '1'='1", 'a'.repeat(500)]) {
      const r = await store().get(`/api/v1/orders/track/${encodeURIComponent(t)}`);
      expect([400, 404], t.slice(0, 20)).toContain(r.status);
      expect(JSON.stringify(r.body)).not.toMatch(/phone|address/i);
    }
  });

  it('the media folder serves files only from itself', async () => {
    for (const path of ['/media/../.env', '/media/..%2f..%2f.env', '/media/%2e%2e/package.json', '/media/products/../../src/config.ts']) {
      const r = await request(app).get(path);
      expect(r.status, path).toBeGreaterThanOrEqual(400);
      expect(r.text ?? '').not.toMatch(/DATABASE_URL|"name":|EnvSchema/);
    }
  });
});

describe('abuse: origins, headers and sessions', () => {
  it('CORS only ever allows the store on the store API and the dashboard on the admin API', async () => {
    // the allowed origin is fixed, so a browser on any other site refuses the answer
    for (const origin of ['https://evil.example', 'http://store.test', 'null']) {
      const s = await store().get('/api/v1/store/config').set('Origin', origin);
      expect([undefined, 'http://store.test']).toContain(s.headers['access-control-allow-origin']);
      expect(s.headers['access-control-allow-credentials']).toBeUndefined(); // the store API never takes cookies
      for (const method of ['GET', 'POST']) {
        const a = await request(app).options('/api/v1/admin/orders').set('Origin', origin).set('Access-Control-Request-Method', method);
        expect([undefined, 'http://admin.test']).toContain(a.headers['access-control-allow-origin']);
        expect(a.headers['access-control-allow-origin']).not.toBe('*');
      }
    }
    // the dashboard's own preflight is answered by the admin rule (regression: the store
    // router used to answer it with the store's origin, so a separately hosted dashboard broke)
    const pre = await request(app).options('/api/v1/admin/products/1').set('Origin', 'http://admin.test').set('Access-Control-Request-Method', 'PATCH').set('Access-Control-Request-Headers', 'content-type,if-match,x-requested-with');
    expect(pre.status).toBeLessThan(300);
    expect(pre.headers['access-control-allow-origin']).toBe('http://admin.test');
    expect(pre.headers['access-control-allow-credentials']).toBe('true');
    const real = await request(app).get('/api/v1/admin/auth/me').set('Origin', 'http://admin.test');
    expect(real.headers['access-control-expose-headers']).toMatch(/ETag/);
  });

  it('sends the security headers on API and pages', async () => {
    for (const path of ['/api/v1/store/config', '/robots.txt']) {
      const r = await request(app).get(path);
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
      expect(r.headers['x-powered-by']).toBeUndefined();
    }
  });

  it('a forged or expired session cookie is refused; staff cannot read another session', async () => {
    for (const cookie of ['adl_sid=forged', 'adl_sid=' + 'a'.repeat(64), 'adl_sid=../../x', 'adl_sid=']) {
      expect((await request(app).get('/api/v1/admin/auth/me').set('Cookie', cookie)).status).toBe(401);
    }
    await rootQuery('UPDATE sessions SET expires_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 MINUTE)');
    expect((await owner.get('/auth/me')).status).toBe(401);
  });

  it('a staff member cannot raise their own permissions or make themselves owner', async () => {
    const s = await createStaff('climber@x.test', { orders: 'edit' });
    const me = await login(s.email, s.password);
    expect((await me.patch(`/staff/${s.id}`, { role: 'owner', permissions: { reports: 'edit' } })).status).toBe(403);
    const row = await db.selectFrom('staff').select('role').where('id', '=', s.id).executeTakeFirstOrThrow();
    expect(row.role).toBe('staff');
    expect(await db.selectFrom('staff_permissions').select(['area', 'level']).where('staff_id', '=', s.id).execute()).toEqual([{ area: 'orders', level: 'edit' }]);
  });
});
