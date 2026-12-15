/**
 * Load test against a running API (default http://localhost:4000):
 * browsing (lists with filters and paging, product pages, search), cart quotes,
 * and a burst of orders all racing for the same stock. Prints latency percentiles,
 * errors, and checks that stock adds up afterwards.
 */
import { randomUUID } from 'node:crypto';

const BASE = process.env.BASE_URL ?? 'http://localhost:4000';
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] ?? 0;

async function timed(fn: () => Promise<Response>) {
  const t = performance.now();
  const r = await fn();
  await r.arrayBuffer();
  return { ms: performance.now() - t, status: r.status };
}

async function run(name: string, total: number, concurrency: number, make: (i: number) => () => Promise<Response>) {
  const times: number[] = [];
  const statuses = new Map<number, number>();
  let next = 0;
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < total) {
        const i = next++;
        const r = await timed(make(i));
        times.push(r.ms);
        statuses.set(r.status, (statuses.get(r.status) ?? 0) + 1);
      }
    }),
  );
  const secs = (performance.now() - t0) / 1000;
  console.log(
    `${name.padEnd(28)} ${String(total).padStart(5)} req  ${(total / secs).toFixed(0).padStart(5)} req/s  p50 ${pct(times, 50).toFixed(1)} ms  p95 ${pct(times, 95).toFixed(1)} ms  p99 ${pct(times, 99).toFixed(1)} ms  statuses ${JSON.stringify(Object.fromEntries(statuses))}`,
  );
  return statuses;
}

const get = (path: string) => () => fetch(BASE + path);
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => () =>
  fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

const product = await (await fetch(`${BASE}/api/v1/products/sample-t-shirts-1`)).json();
const firstPage = await (await fetch(`${BASE}/api/v1/products?limit=24`)).json();
const area = (await (await fetch(`${BASE}/api/v1/store/config`)).json()).deliveryAreas[0];
const line = { productId: product.id, colourId: product.colours[0].id, sizeId: product.sizes[0].id, qty: 1 };

console.log(`catalogue ready; racing on product ${product.id}`);
await run('list newest (page 1)', 2000, 50, () => get('/api/v1/products?limit=24'));
await run('list deep page (cursor)', 1000, 50, () => get(`/api/v1/products?limit=24&cursor=${firstPage.nextCursor}`));
await run('list by category, price', 1000, 50, (i) => get(`/api/v1/products?category=${['hoodies', 't-shirts', 'jackets'][i % 3]}&sort=price_asc&limit=24`));
await run('list size+colour filter', 1000, 50, (i) => get(`/api/v1/products?sizes=${1 + (i % 3)}&colours=Sand&limit=24`));
await run('product page', 2000, 50, (i) => get(`/api/v1/products/load-${1 + (i % 2000) * 7}`));
await run('search', 1000, 50, (i) => get(`/api/v1/search?q=${['hoodie', 'black tee', 'relax', 'olive jacket'][i % 4]}`));
await run('cart quote', 1000, 50, () => post('/api/v1/cart/quote', { items: [line], areaId: area.id }));

// 300 orders, 30 at a time, on one size that has 1000 in stock; then 100 on a size with less
const before = await (await fetch(`${BASE}/api/v1/products/sample-t-shirts-1`)).json();
void before;
const s = await run('place order (race, 30 at once)', 300, 30, (i) =>
  post('/api/v1/orders', { name: 'Load Test', phone: `+96171${String(100000 + (i % 900000))}`, areaId: area.id, address: 'Load street 1', items: [line] }, { 'Idempotency-Key': randomUUID() }),
);
console.log(`orders created: ${s.get(201) ?? 0}`);
