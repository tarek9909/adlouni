// Times the dashboard's read endpoints against the 100 ms target, signed in as the owner.
// Reports the first (cold) call and the median of 9 warm calls; exits 1 if a median is >= 100 ms.
//   node scripts/time-admin.mjs [http://127.0.0.1:4400]   (owner from tests/e2e.env, test values only)
import { readFileSync } from 'node:fs';

const B = `${process.argv[2] ?? 'http://127.0.0.1:4400'}/api/v1/admin`;
const env = Object.fromEntries(
  readFileSync(new URL('../../../tests/e2e.env', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^\w+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const H = { 'X-Requested-With': 'adlouni-admin', 'Content-Type': 'application/json' };
const login = await fetch(`${B}/auth/login`, { method: 'POST', headers: H, body: JSON.stringify({ email: env.OWNER_EMAIL, password: env.OWNER_PASSWORD }) });
if (!login.ok) throw new Error(`login failed ${login.status}`);
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const get = (p) => fetch(B + p, { headers: { ...H, Cookie: cookie } });
const first = await (await get('/orders?limit=1')).json();
const anyOrder = first.items?.[0]?.id;
const anyProduct = (await (await get('/products?limit=1')).json()).items?.[0]?.id;

const eps = [
  '/auth/me',
  '/reports/overview',
  '/orders/count',
  '/orders/counts',
  '/orders?limit=50',
  '/orders?status=new&limit=50',
  '/orders?q=ADL&limit=50',
  ...(anyOrder ? [`/orders/${anyOrder}`] : []),
  '/customers?limit=50',
  '/products?limit=50',
  '/products?lowStock=true&limit=50',
  '/products?q=hoodie&limit=50',
  ...(anyProduct ? [`/products/${anyProduct}`] : []),
  '/categories',
  '/size-sets',
  '/promotions',
  '/codes?limit=50',
  '/loyalty/rules',
  '/delivery-areas',
  '/home-slides',
  '/pages',
  '/settings',
  '/staff',
  '/activity?limit=50',
  '/reports/sales?range=30d',
  '/reports/by-product?range=30d',
];

let slow = 0;
for (const p of eps) {
  const t = [];
  for (let i = 0; i < 10; i++) {
    const s = performance.now();
    const r = await get(p);
    await r.arrayBuffer();
    if (!r.ok) throw new Error(`GET ${p} -> ${r.status}`);
    t.push(performance.now() - s);
  }
  const warm = t.slice(1).sort((x, y) => x - y);
  const med = warm[Math.floor(warm.length / 2)];
  if (med >= 100) slow++;
  console.log(`${med.toFixed(1).padStart(6)} ms median  ${warm.at(-1).toFixed(1).padStart(6)} max  ${t[0].toFixed(1).padStart(6)} first   GET ${p}`);
}
console.log(slow ? `\n${slow} dashboard endpoint(s) over 100 ms` : '\nall dashboard endpoints under 100 ms');
process.exit(slow ? 1 : 0);
