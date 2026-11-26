import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';
import { createConnection } from 'mysql2/promise';
import { API_URL, ENV, OWNER } from './env.mjs';

export { API_URL, ENV, OWNER };
export const XRW = { 'X-Requested-With': 'adlouni-admin' };

export async function signIn(page: Page, who: { email: string; password: string } = OWNER) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Password').fill(who.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

/** Runs SQL as root on the e2e database (never the dev one). */
export async function rootSql<T = unknown>(sql: string, params: unknown[] = []): Promise<T> {
  const c = await createConnection({ uri: ENV.DATABASE_ADMIN_URL!, timezone: 'Z' });
  try {
    const [rows] = await c.query(sql, params);
    return rows as T;
  } finally {
    await c.end();
  }
}

/** Gives a staff member a known password through a reset token, the same path an invite uses. */
export async function setPassword(request: APIRequestContext, staffId: number, password: string) {
  const token = randomBytes(24).toString('hex');
  await rootSql('INSERT INTO password_resets (staff_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 HOUR))', [staffId, createHash('sha256').update(token).digest()]);
  const r = await request.post(`${API_URL}/api/v1/admin/auth/reset`, { data: { token, password }, headers: XRW });
  if (!r.ok()) throw new Error(`reset failed ${r.status()}`);
}

/** A staff member with the given areas, ready to sign in. */
export async function makeStaff(request: APIRequestContext, permissions: Record<string, 'view' | 'edit'>, label = 'staff') {
  const email = `e2e-${label}-${randomUUID().slice(0, 8)}@adlouni.test`;
  const r = await rootSql<{ insertId: number }>("INSERT INTO staff (name, email, role, password_hash) VALUES (?, ?, 'staff', 'x')", [`E2E ${label}`, email]);
  const id = r.insertId;
  for (const [area, level] of Object.entries(permissions)) await rootSql('INSERT INTO staff_permissions (staff_id, area, level) VALUES (?, ?, ?)', [id, area, level]);
  const password = `Pw-${randomUUID()}`;
  await setPassword(request, id, password);
  return { id, email, password };
}

/** Places a store order through the public API (as a shopper would). */
export async function placeOrder(request: APIRequestContext, opts: { phone?: string; productSlug?: string; code?: string } = {}): Promise<{ id: number; number: string; token: string; phone: string }> {
  const cfg = await (await request.get(`${API_URL}/api/v1/store/config`)).json();
  const list = opts.productSlug ? { items: [{ slug: opts.productSlug }] } : await (await request.get(`${API_URL}/api/v1/products?limit=24`)).json();
  for (const card of list.items) {
    if (card.soldOut) continue;
    const p = await (await request.get(`${API_URL}/api/v1/products/${card.slug}`)).json();
    const v = p.availability.find((a: { inStock: boolean }) => a.inStock);
    if (!v) continue;
    const phone = opts.phone ?? `+96176${String(Date.now()).slice(-6)}`;
    const r = await request.post(`${API_URL}/api/v1/orders`, {
      headers: { 'Idempotency-Key': randomUUID() },
      data: { name: 'E2E Shopper', phone, areaId: cfg.deliveryAreas[0].id, address: 'Test street 12, building 3', items: [{ productId: p.id, colourId: v.colourId, sizeId: v.sizeId, qty: 1 }], code: opts.code, website: '', startedAt: Date.now() - 20_000 },
    });
    if (!r.ok()) throw new Error(`order failed ${r.status()} ${await r.text()}`);
    const o = await r.json();
    const row = await rootSql<{ id: number }[]>('SELECT id FROM orders WHERE number = ?', [o.number]);
    return { id: row[0]!.id, number: o.number, token: o.trackingToken, phone };
  }
  throw new Error('no product in stock');
}
