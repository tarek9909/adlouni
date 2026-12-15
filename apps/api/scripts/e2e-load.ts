/**
 * Load test with pass/fail limits, against the e2e API (npm run test:all runs it):
 * 50 shoppers at once browse lists, product pages and search, ask for cart quotes, and
 * 200 orders race for one size with only 40 in stock.
 * Fails when: any 5xx, a browse/quote p95 at or over LIMIT_MS, more or fewer than 40 orders
 * placed, or stock that does not add up afterwards.
 *   npx tsx --env-file=../../tests/e2e.env scripts/e2e-load.ts
 */
import { randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';

const BASE = `http://127.0.0.1:${process.env.API_PORT ?? 4400}`;
const LIMIT_MS = Number(process.env.LOAD_P95_MS ?? 100);
const SHOPPERS = 50;
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] ?? 0;
const problems: string[] = [];

async function run(name: string, total: number, concurrency: number, make: (i: number) => Promise<Response>, p95Limit: number | null) {
  const times: number[] = [];
  const statuses = new Map<number, number>();
  let next = 0;
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < total) {
        const i = next++;
        const t = performance.now();
        const r = await make(i);
        await r.arrayBuffer();
        times.push(performance.now() - t);
        statuses.set(r.status, (statuses.get(r.status) ?? 0) + 1);
      }
    }),
  );
  const secs = (performance.now() - t0) / 1000;
  const p95 = pct(times, 95);
  console.log(`${name.padEnd(30)} ${String(total).padStart(5)} req ${(total / secs).toFixed(0).padStart(5)}/s  p50 ${pct(times, 50).toFixed(1).padStart(6)} ms  p95 ${p95.toFixed(1).padStart(6)} ms  ${JSON.stringify(Object.fromEntries(statuses))}`);
  for (const [s, n] of statuses) if (s >= 500) problems.push(`${name}: ${n} answers with status ${s}`);
  if (p95Limit !== null && p95 >= p95Limit) problems.push(`${name}: p95 ${p95.toFixed(1)} ms is at or over ${p95Limit} ms`);
  return statuses;
}

const get = (path: string) => fetch(BASE + path);
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

const db = await mysql.createConnection({ uri: process.env.DATABASE_ADMIN_URL!, timezone: 'Z' });
const cfg = await (await get('/api/v1/store/config')).json();
const page1 = await (await get('/api/v1/products?limit=24')).json();
const slugs: string[] = page1.items.map((c: { slug: string }) => c.slug);

// one size of one product gets exactly 40 on hand and nothing reserved
const target = await (await get(`/api/v1/products/${slugs[0]}`)).json();
const colourId = target.colours[0].id;
const sizeId = target.sizes[0].id;
await db.query('UPDATE stock SET on_hand = reserved + 40 WHERE product_id = ? AND colour_id = ? AND size_id = ?', [target.id, colourId, sizeId]);
const [[before]] = (await db.query('SELECT on_hand, reserved FROM stock WHERE product_id = ? AND colour_id = ? AND size_id = ?', [target.id, colourId, sizeId])) as unknown as [[{ on_hand: number; reserved: number }]];
const line = { productId: target.id, colourId, sizeId, qty: 1 };
// the product's cached page must see the new stock
await get(`/api/v1/products/${slugs[0]}`);

console.log(`${SHOPPERS} shoppers at once against ${BASE}; p95 limit ${LIMIT_MS} ms\n`);
await run('product list', 1000, SHOPPERS, (i) => get(`/api/v1/products?limit=24${i % 3 ? `&sort=${i % 2 ? 'price_asc' : 'price_desc'}` : ''}`), LIMIT_MS);
await run('category + filters', 600, SHOPPERS, (i) => get(`/api/v1/products?category=${['hoodies', 't-shirts', 'jackets', 'trousers', 'dresses'][i % 5]}&sizes=${1 + (i % 3)}&limit=24`), LIMIT_MS);
await run('product page', 1000, SHOPPERS, (i) => get(`/api/v1/products/${slugs[i % slugs.length]}`), LIMIT_MS);
await run('search', 600, SHOPPERS, (i) => get(`/api/v1/search?q=${['hoodie', 'black', 'relaxed', 'jacket', 'boxy tee'][i % 5]}`), LIMIT_MS);
await run('cart quote', 600, SHOPPERS, () => post('/api/v1/cart/quote', { items: [line], areaId: cfg.deliveryAreas[0].id }), LIMIT_MS);
const orders = await run(
  'orders racing for 40 units',
  200,
  SHOPPERS,
  (i) => post('/api/v1/orders', { name: 'Load Shopper', phone: `+96171${String(300000 + ((i * 7 + (Date.now() % 1000)) % 600000))}`, areaId: cfg.deliveryAreas[0].id, address: 'Load street 1, building 2', items: [line], startedAt: Date.now() - 30_000 }, { 'Idempotency-Key': randomUUID() }),
  null,
);

const placed = orders.get(201) ?? 0;
const [[after]] = (await db.query('SELECT on_hand, reserved, available FROM stock WHERE product_id = ? AND colour_id = ? AND size_id = ?', [target.id, colourId, sizeId])) as unknown as [[{ on_hand: number; reserved: number; available: number }]];
console.log(`\norders placed: ${placed} of 200 (40 in stock); stock now ${JSON.stringify(after)}`);
if (placed !== 40) problems.push(`expected exactly 40 orders for 40 units, got ${placed}`);
if (after.available !== 0 || after.reserved !== before.reserved + placed) problems.push(`stock does not add up: ${JSON.stringify({ before, after, placed })}`);
const [bad] = (await db.query(`SELECT COUNT(*) n FROM stock s WHERE s.available < 0 OR s.reserved <> (
  SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
  WHERE o.status IN ('new', 'confirmed') AND oi.product_id = s.product_id AND oi.colour_id = s.colour_id AND oi.size_id = s.size_id)`)) as unknown as [[{ n: number }]];
if (Number(bad[0]!.n)) problems.push(`${bad[0]!.n} stock rows whose reservations don't match open orders`);
await db.end();

console.log(problems.length ? `\nFAILED\n  ${problems.join('\n  ')}` : '\nload test passed: no errors, every p95 under the limit, nothing oversold');
process.exit(problems.length ? 1 : 0);
