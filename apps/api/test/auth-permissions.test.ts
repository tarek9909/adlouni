import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { sentMail } from '../src/lib/notify.ts';
import { app, createStaff, login, makeProduct, OWNER, resetDb } from './helpers.ts';

beforeEach(resetDb);
const H = { 'X-Requested-With': 'adlouni-admin' };

describe('sessions', () => {
  it('logs in with an HttpOnly cookie, returns me, logs out', async () => {
    const r = await request(app).post('/api/v1/admin/auth/login').set(H).send(OWNER);
    expect(r.status).toBe(200);
    const cookie = r.headers['set-cookie']![0]!;
    expect(cookie).toMatch(/adl_sid=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(r.body).toMatchObject({ role: 'owner', flags: { assistant: false } });
    const me = await request(app).get('/api/v1/admin/auth/me').set('Cookie', cookie);
    expect(me.body.email).toBe(OWNER.email);
    await request(app).post('/api/v1/admin/auth/logout').set(H).set('Cookie', cookie).expect(204);
    expect((await request(app).get('/api/v1/admin/auth/me').set('Cookie', cookie)).status).toBe(401);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const a = await request(app).post('/api/v1/admin/auth/login').set(H).send({ email: OWNER.email, password: 'wrong-password' });
    const b = await request(app).post('/api/v1/admin/auth/login').set(H).send({ email: 'nobody@x.test', password: 'wrong-password' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body).toEqual(b.body);
  });

  it('locks out after 5 failed attempts', async () => {
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await request(app).post('/api/v1/admin/auth/login').set(H).send({ email: 'lock@x.test', password: 'bad-password-x' })).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('refuses admin writes without the CSRF header', async () => {
    const r = await request(app).post('/api/v1/admin/auth/login').send(OWNER);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('csrf');
  });

  it('resets a password with an emailed single-use link and signs out everywhere', async () => {
    const before = await login();
    sentMail.length = 0;
    await request(app).post('/api/v1/admin/auth/forgot').set(H).send({ email: OWNER.email }).expect(200);
    await request(app).post('/api/v1/admin/auth/forgot').set(H).send({ email: 'unknown@x.test' }).expect(200);
    expect(sentMail).toHaveLength(1);
    const token = /\/reset\/([A-Za-z0-9_-]+)/.exec(sentMail[0]!.text)![1]!;
    await request(app).post('/api/v1/admin/auth/reset').set(H).send({ token, password: 'short' }).expect(400);
    await request(app).post('/api/v1/admin/auth/reset').set(H).send({ token, password: 'A-New-Password-9' }).expect(200);
    expect((await request(app).post('/api/v1/admin/auth/reset').set(H).send({ token, password: 'Another-Pass-99' })).body.error.code).toBe('bad_token');
    expect((await before.get('/auth/me')).status).toBe(401);
    await login(OWNER.email, 'A-New-Password-9');
  });
});

describe('permissions', () => {
  it('staff see only their areas; view cannot edit; owner-only areas stay closed', async () => {
    const s = await createStaff('clerk@x.test', { orders: 'edit', products: 'view' });
    const clerk = await login(s.email, s.password);
    expect((await clerk.get('/orders')).status).toBe(200);
    expect((await clerk.get('/products')).status).toBe(200);
    const denied = await clerk.post('/products', { title: 'x' });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('forbidden_area');
    expect((await clerk.get('/promotions')).status).toBe(403);
    expect((await clerk.get('/reports/overview')).status).toBe(403);
    expect((await clerk.get('/staff')).status).toBe(403);
    expect((await clerk.get('/settings')).status).toBe(403);
    expect((await clerk.get('/activity')).status).toBe(403);
  });

  it('a permission change applies on the next request', async () => {
    const s = await createStaff('p@x.test', { orders: 'view' });
    const clerk = await login(s.email, s.password);
    expect((await clerk.get('/customers')).status).toBe(403);
    const owner = await login();
    await owner.patch(`/staff/${s.id}`, { permissions: { customers: 'view' } }).expect(200);
    expect((await clerk.get('/customers')).status).toBe(200);
  });

  it('deactivating a staff member ends their sessions', async () => {
    const s = await createStaff('gone@x.test', { orders: 'edit' });
    const clerk = await login(s.email, s.password);
    const owner = await login();
    await owner.patch(`/staff/${s.id}`, { isActive: false }).expect(200);
    expect((await clerk.get('/orders')).status).toBe(401);
  });

  it('lists staff for the owner without password hashes', async () => {
    await createStaff('listed@x.test', { orders: 'view' });
    const owner = await login();
    const r = await owner.get('/staff');
    expect(r.status).toBe(200);
    expect(r.body.items.map((s: { email: string }) => s.email)).toEqual(expect.arrayContaining([OWNER.email, 'listed@x.test']));
    expect(JSON.stringify(r.body)).not.toMatch(/password|hash/i);
    expect(r.body.items.find((s: { email: string }) => s.email === 'listed@x.test')).toMatchObject({ role: 'staff', is_active: true });
  });

  it('invites staff by email with a set-password link', async () => {
    const owner = await login();
    sentMail.length = 0;
    const r = await owner.post('/staff', { name: 'New Person', email: 'new@x.test', permissions: { orders: 'edit' } });
    expect(r.status).toBe(201);
    expect(r.body.permissions).toEqual({ orders: 'edit' });
    expect(sentMail[0]!.to).toBe('new@x.test');
    expect((await owner.post('/staff', { name: 'Dup', email: 'NEW@x.test' })).body.error.code).toBe('email_taken');
  });
});

describe('the store always keeps an active owner', () => {
  it('refuses to demote or deactivate the last owner', async () => {
    const owner = await login();
    const me = await db.selectFrom('staff').select('id').where('email', '=', OWNER.email).executeTakeFirstOrThrow();
    expect((await owner.patch(`/staff/${me.id}`, { role: 'staff' })).body.error.code).toBe('last_owner');
    expect((await owner.patch(`/staff/${me.id}`, { isActive: false })).body.error.code).toBe('last_owner');
  });

  it('two owners demoting each other at the same moment: exactly one succeeds', async () => {
    const second = await createStaff('owner2@x.test', {}, 'owner');
    const me = await db.selectFrom('staff').select('id').where('email', '=', OWNER.email).executeTakeFirstOrThrow();
    const a = await login();
    const b = await login(second.email, second.password);
    for (let round = 0; round < 5; round++) {
      await db.updateTable('staff').set({ role: 'owner', is_active: 1 }).where('id', 'in', [me.id, second.id]).execute();
      const [r1, r2] = await Promise.all([a.patch(`/staff/${second.id}`, { role: 'staff' }), b.patch(`/staff/${me.id}`, { role: 'staff' })]);
      // the loser is refused either as the last owner (409, the requests overlapped) or, when its
      // request is read after the winner's change committed, as no longer an owner (403)
      const [win, lose] = [r1, r2].sort((x, y) => x.status - y.status);
      expect(win!.status).toBe(200);
      expect([403, 409]).toContain(lose!.status);
      expect(lose!.body.error.code).toBe(lose!.status === 409 ? 'last_owner' : 'forbidden_area');
      const owners = await db.selectFrom('staff').select('id').where('role', '=', 'owner').where('is_active', '=', 1).execute();
      expect(owners).toHaveLength(1);
    }
  });

  it('refuses a stale edit with 412 when If-Match no longer matches', async () => {
    const s = await createStaff('etag@x.test', {});
    const owner = await login();
    const first = await owner.get(`/staff/${s.id}`);
    const etag = first.headers.etag!;
    expect(etag).toMatch(/^W\/"\d+"$/);
    await owner.patch(`/staff/${s.id}`, { name: 'Changed' }, etag).expect(200);
    const stale = await owner.patch(`/staff/${s.id}`, { name: 'Again' }, etag);
    expect(stale.status).toBe(412);
    expect(stale.body.error.code).toBe('stale_record');
  });
});

describe('read access the dashboard screens rely on', () => {
  it('lets product, promotion and code staff read catalogue lists but not change them', async () => {
    const s = await createStaff('prod@x.test', { products: 'edit' });
    const a = await login(s.email, s.password);
    for (const path of ['/categories', '/size-sets', '/size-charts']) expect((await a.get(path)).status).toBe(200);
    expect((await a.post('/categories', { name: 'Nope' })).status).toBe(403);
    const none = await createStaff('none@x.test', { customers: 'view' });
    expect((await (await login(none.email, none.password)).get('/categories')).status).toBe(403);
  });

  it('lets order editors read the product list and one product (for order edits) but nothing else', async () => {
    const p = await makeProduct();
    const s = await createStaff('ord@x.test', { orders: 'edit' });
    const a = await login(s.email, s.password);
    expect((await a.get('/products')).status).toBe(200);
    expect((await a.get(`/products/${p.productId}`)).status).toBe(200);
    expect((await a.patch(`/products/${p.productId}`, { title: 'x' })).status).toBe(403);
    const viewer = await createStaff('ordview@x.test', { orders: 'view' });
    expect((await (await login(viewer.email, viewer.password)).get(`/products/${p.productId}`)).status).toBe(403);
  });

  it('returns the store facts every screen needs with the session', async () => {
    const me = await (await login()).get('/auth/me');
    expect(me.body.store).toMatchObject({ timeZone: 'Asia/Beirut', lowStockThreshold: 3, defaultCountryCode: '961' });
  });

  it('turns a duplicate name on rename into 409, not a server error', async () => {
    const owner = await login();
    const a = await owner.post('/delivery-areas', { name: 'Area A', feeCents: 100 });
    await owner.post('/delivery-areas', { name: 'Area B', feeCents: 100 });
    const r = await owner.patch(`/delivery-areas/${a.body.id}`, { name: 'Area B' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('duplicate');
  });
});
