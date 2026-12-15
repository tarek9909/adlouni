import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import express from 'express';
import mysql from 'mysql2/promise';
import { sql } from 'kysely';
import request from 'supertest';
import sharp from 'sharp';
import { buildApp } from '../src/app.ts';
import { db } from '../src/db/index.ts';
import { seed } from '../src/db/seed.ts';
import { cache } from '../src/lib/cache.ts';
import { _resetPhoneLimiter } from '../src/services/checkout.ts';
import { hashPassword } from '../src/modules/auth.ts';

import { CALLS_FILE } from './lib/calls.ts';
import { shapeOf } from './lib/shape.ts';

/**
 * The real app behind a thin recorder: each answered request is logged (method, path, status,
 * JSON shape) so global teardown can check route coverage and the response contract.
 * Requests marked X-Test-Matrix (the permission sweep) don't count as coverage.
 */
const inner = buildApp();
export const app = express();
app.use((req, res, next) => {
  if (req.get('X-Test-Matrix')) return inner(req, res, next);
  let body: unknown;
  const json = res.json.bind(res);
  res.json = (b: unknown) => {
    body = b;
    return json(b);
  };
  res.on('finish', () => {
    appendFileSync(CALLS_FILE, `${JSON.stringify({ m: req.method, url: req.originalUrl.split('?')[0], s: res.statusCode, shape: body === undefined ? null : shapeOf(body) })}
`);
  });
  return inner(req, res, next);
});
export const OWNER = { email: 'owner@adlouni.test', password: 'Owner-Password-1' };

let admin: mysql.Connection | undefined;
export async function rootQuery(q: string, params: unknown[] = []) {
  admin ??= await mysql.createConnection({ uri: process.env.DATABASE_ADMIN_URL!, multipleStatements: true, timezone: 'Z' });
  const [rows] = await admin.query(q, params);
  return rows as Array<Record<string, unknown>>;
}

/** Empties every table (as root, since the app user may not delete) and seeds the basics. */
export async function resetDb() {
  const tables = (await rootQuery(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name <> 'schema_migrations'",
  )) as Array<{ t: string }>;
  await rootQuery(`SET FOREIGN_KEY_CHECKS = 0; ${tables.map((r) => `TRUNCATE TABLE \`${r.t}\`;`).join(' ')} SET FOREIGN_KEY_CHECKS = 1;`);
  await seed({ ownerEmail: OWNER.email, ownerPassword: OWNER.password, sampleData: false });
  cache.clear();
  _resetPhoneLimiter();
}

/** A logged-in agent that sends the CSRF header on every request. */
export async function login(email = OWNER.email, password = OWNER.password) {
  const agent = request.agent(app);
  const r = await agent.post('/api/v1/admin/auth/login').set('X-Requested-With', 'adlouni-admin').send({ email, password });
  if (r.status !== 200) throw new Error(`login failed ${r.status} ${JSON.stringify(r.body)}`);
  const h = { 'X-Requested-With': 'adlouni-admin' };
  return {
    agent,
    get: (url: string) => agent.get(`/api/v1/admin${url}`).set(h),
    post: (url: string, body?: object) => agent.post(`/api/v1/admin${url}`).set(h).send(body ?? {}),
    patch: (url: string, body: object, etag?: string) => {
      const r2 = agent.patch(`/api/v1/admin${url}`).set(h);
      if (etag) r2.set('If-Match', etag);
      return r2.send(body);
    },
    put: (url: string, body: object) => agent.put(`/api/v1/admin${url}`).set(h).send(body),
    del: (url: string) => agent.delete(`/api/v1/admin${url}`).set(h),
  };
}
export type Admin = Awaited<ReturnType<typeof login>>;

export async function createStaff(email: string, permissions: Record<string, 'view' | 'edit'>, role: 'owner' | 'staff' = 'staff', password = 'Staff-Password-1') {
  const r = await db.insertInto('staff').values({ name: email.split('@')[0]!, email, role, password_hash: await hashPassword(password) }).executeTakeFirstOrThrow();
  const id = Number(r.insertId);
  for (const [area, level] of Object.entries(permissions)) {
    await db.insertInto('staff_permissions').values({ staff_id: id, area: area as never, level }).execute();
  }
  return { id, email, password };
}

/** One published product with colours x sizes and the given stock in every cell. */
export async function makeProduct(opts: { title?: string; priceCents?: number; stock?: number; category?: string; colours?: string[]; sizes?: string[]; status?: 'published' | 'draft' } = {}) {
  const catName = opts.category ?? 'Hoodies';
  const slug = catName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  await db.insertInto('categories').values({ name: catName, slug }).ignore().execute();
  const cat = await db.selectFrom('categories').select('id').where('slug', '=', slug).executeTakeFirstOrThrow();
  const set = await db.selectFrom('size_sets').select('id').where('name', '=', 'Clothing').executeTakeFirstOrThrow();
  const sizes = await db.selectFrom('sizes').select(['id', 'label']).where('size_set_id', '=', set.id).where('label', 'in', opts.sizes ?? ['S', 'M', 'L']).orderBy('sort_order').execute();
  const title = opts.title ?? `Product ${randomUUID().slice(0, 8)}`;
  const r = await db
    .insertInto('products')
    .values({
      category_id: cat.id,
      size_set_id: set.id,
      title,
      slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      price_cents: opts.priceCents ?? 4000,
      status: opts.status ?? 'published',
      published_at: new Date(),
      search_text: `${catName} ${(opts.colours ?? ['Sand']).join(' ')}`,
    })
    .executeTakeFirstOrThrow();
  const productId = Number(r.insertId);
  await db.insertInto('product_sizes').values(sizes.map((s) => ({ product_id: productId, size_id: s.id }))).execute();
  const colours = opts.colours ?? ['Sand'];
  await db.insertInto('colours').values(colours.map((name, i) => ({ product_id: productId, name, hex: '#D8C9B0', sort_order: i }))).execute();
  await sql`INSERT INTO stock (product_id, colour_id, size_id, on_hand) SELECT c.product_id, c.id, ps.size_id, ${opts.stock ?? 10}
    FROM colours c JOIN product_sizes ps ON ps.product_id = c.product_id WHERE c.product_id = ${productId}`.execute(db);
  const colourRows = await db.selectFrom('colours').select(['id', 'name']).where('product_id', '=', productId).orderBy('sort_order').execute();
  cache.clear();
  return { productId, categoryId: cat.id, colours: colourRows, sizes, title, slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-') };
}

export async function makeArea(name = 'Downtown', feeCents = 400) {
  await db.insertInto('delivery_areas').values({ name, fee_cents: feeCents }).ignore().execute();
  return (await db.selectFrom('delivery_areas').select('id').where('name', '=', name).executeTakeFirstOrThrow()).id;
}

export async function stockOf(productId: number, colourId: number, sizeId: number) {
  return db.selectFrom('stock').select(['on_hand', 'reserved', 'available']).where('product_id', '=', productId).where('colour_id', '=', colourId).where('size_id', '=', sizeId).executeTakeFirstOrThrow();
}

let phoneSeq = Math.floor(Math.random() * 900_000);
/** A valid Lebanese mobile (71 + six digits), different on every call. */
export const newPhone = () => `+96171${String(100_000 + (++phoneSeq % 900_000))}`;

export function order(body: Record<string, unknown>, key: string = randomUUID()) {
  return request(app).post('/api/v1/orders').set('Idempotency-Key', key).send({ name: 'Maya Khoury', address: 'Street 1, Building 2', ...body });
}

export async function pngBuffer(w = 800, h = 1000) {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: 216, g: 201, b: 176 } } }).png().toBuffer();
}

export const store = () => request(app);
