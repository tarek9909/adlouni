// Calls every endpoint in the inventory (perf/GOAL.md) under concurrency against the benchmark
// stack: 50 shoppers and 10 staff at once, reads and writes mixed in one shuffled queue, at least
// N requests per endpoint (default 1000). The API writes the raw log (PERF_LOG=1); this script
// also writes the client-side time of each request (request sent -> whole body read) to
// perf/logs/<run>.client.jsonl.
//   node perf/bench.mjs [--n 1000] [--only store|admin] [--run name]
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createWriteStream, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import sharp from 'sharp';

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const N = Number(opt('--n', 1000));
const ONLY = opt('--only', null);
// diagnostics only (never for a reported run): leave out the items whose path matches this regex
const SKIP = opt('--skip', null) ? new RegExp(opt('--skip', null)) : null;
const RUN = opt('--run', `bench-${new Date().toISOString().replace(/[:.]/g, '-')}`);
const env = Object.fromEntries(
  readFileSync(fileURLToPath(new URL(opt('--env', './perf.env'), new URL('./', import.meta.url))), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^\w+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const ORIGIN = `http://127.0.0.1:${env.API_PORT}`;
// the unsubscribe link's token, made the way apps/api/src/lib/mailer.ts makes it (same development secret)
const settingsKey = createHash('sha256').update(`settings:${env.SETTINGS_SECRET ?? 'adlouni-development-settings-secret'}`).digest();
const unsubscribeToken = (id) => createHmac('sha256', settingsKey).update(`unsubscribe:${id}`).digest('base64url').slice(0, 22);
const A = '/api/v1/admin';
const STORE_USERS = 50;
const STAFF = 10;
const clientLog = createWriteStream(fileURLToPath(new URL(`./logs/${RUN}.client.jsonl`, import.meta.url)));
const H = { 'X-Requested-With': 'adlouni-admin' };
const tag = randomBytes(3).toString('hex'); // keeps names unique across runs on the same data
const pick = (xs, i) => xs[i % xs.length];
const db = await mysql.createConnection({ uri: env.DATABASE_ADMIN_URL, timezone: 'Z' });
const q = async (s, p = []) => (await db.query(s, p))[0];

/* ------------------------------- client ------------------------------- */
let failures = 0;
async function call(r, who) {
  const headers = { ...(r.headers ?? {}), ...(r.screen ? { 'X-Screen': r.screen } : {}) };
  if (who?.cookie) headers.Cookie = who.cookie;
  if (r.path.startsWith(A) || r.admin) Object.assign(headers, H);
  let body;
  if (r.form) body = r.form;
  else if (r.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(r.body);
  }
  const t = performance.now();
  const res = await fetch(ORIGIN + r.path, { method: r.method ?? 'GET', headers, body });
  const buf = Buffer.from(await res.arrayBuffer());
  const ms = performance.now() - t;
  clientLog.write(`${JSON.stringify({ m: r.method ?? 'GET', url: r.path, s: res.status, ms: Math.round(ms * 100) / 100, screen: r.screen ?? null })}\n`);
  const ok = r.expect ? r.expect.includes(res.status) : res.status < 400;
  if (!ok) {
    failures++;
    if (failures <= 40) console.log(`  unexpected ${res.status} ${r.method ?? 'GET'} ${r.path} ${buf.toString('utf8').slice(0, 200)}`);
  }
  let json;
  if ((res.headers.get('content-type') ?? '').includes('json')) {
    try {
      json = JSON.parse(buf.toString('utf8'));
    } catch {
      /* not json */
    }
  }
  return { status: res.status, json, headers: res.headers, ms };
}

/* ------------------------------- setup -------------------------------- */
console.log(`bench ${RUN}: ${N} per endpoint against ${ORIGIN}`);
const staffSessions = [];
for (let i = 0; i < STAFF; i++) {
  const r = await fetch(`${ORIGIN}${A}/auth/login`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', 'X-Screen': 'admin/login' }, body: JSON.stringify({ email: env.OWNER_EMAIL, password: env.OWNER_PASSWORD }) });
  if (!r.ok) throw new Error(`login failed ${r.status}`);
  staffSessions.push({ cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') });
}
const owner = staffSessions[0];
const aget = async (p) => (await call({ path: A + p, screen: 'bench/setup' }, owner)).json;

const cfg = (await call({ path: '/api/v1/store/config', screen: 'bench/setup' })).json;
const areas = cfg.deliveryAreas.map((a) => a.id);
const catSlugs = cfg.categories.map((c) => c.slug);
const slugs = (await q("SELECT slug FROM products WHERE status = 'published' ORDER BY id")).map((r) => r.slug);
// well-stocked sizes of published products, so the shoppers' orders go through
// every 3rd in-stock size of a published product gets enough units for the bench's orders; the rest keep their real levels
await q("UPDATE stock s JOIN products p ON p.id = s.product_id SET s.on_hand = s.reserved + 5000 WHERE p.status = 'published' AND s.available > 0 AND MOD(s.id, 3) = 0");
const lines = (await q("SELECT s.product_id productId, s.colour_id colourId, s.size_id sizeId FROM stock s JOIN products p ON p.id = s.product_id WHERE p.status = 'published' AND s.available > 1000 ORDER BY s.id")).map((l) => ({ ...l, qty: 1 }));
if (lines.length < 20) throw new Error(`only ${lines.length} well-stocked sizes; reset the perf data`);
const pages = (await q('SELECT slug FROM pages')).map((r) => r.slug);
const adminProducts = (await aget('/products?limit=100')).items;
const productIds = adminProducts.map((p) => p.id);
// an empty store (the e2e sample data) gets a few orders and personal codes first
if ((await q('SELECT COUNT(*) n FROM orders'))[0].n < 50) {
  for (let i = 0; i < 60; i++) {
    const p = `03${String(900000 + i + (Date.now() % 90000)).slice(-6)}`;
    await call({ method: 'POST', path: '/api/v1/orders', headers: { 'Idempotency-Key': randomUUID() }, body: { name: 'Setup Shopper', phone: p, areaId: areas[i % areas.length], address: 'Setup street 1, building 2', items: [lines[i % lines.length]], fillMs: 30_000 }, screen: 'bench/setup' });
    if (i < 20) await call({ method: 'POST', path: `${A}/codes`, body: { kind: 'percent', value: 10, phone: p }, screen: 'bench/setup' }, owner);
  }
}
const orderIds = (await q('SELECT id FROM orders ORDER BY id DESC LIMIT 400')).map((r) => r.id);
const customerIds = (await q('SELECT id FROM customers ORDER BY id DESC LIMIT 400')).map((r) => r.id);
const promoIds = (await q('SELECT id FROM promotions')).map((r) => r.id);
const personalCodes = (await q("SELECT id FROM promo_codes WHERE phone IS NOT NULL ORDER BY id DESC LIMIT 200")).map((r) => r.id);
const sizeSet = (await q("SELECT s.id, ss.id set_id FROM sizes s JOIN size_sets ss ON ss.id = s.size_set_id WHERE ss.name = 'Clothing' ORDER BY s.sort_order")).map((r) => r);
const clothingSet = sizeSet[0].set_id;
const catIds = (await q('SELECT id FROM categories')).map((r) => r.id);
const staffIds = (await q('SELECT id FROM staff')).map((r) => r.id);
const pageIds = (await q('SELECT id FROM pages')).map((r) => r.id);
const trackTokens = (await q('SELECT tracking_token t FROM orders WHERE tracking_token IS NOT NULL ORDER BY id DESC LIMIT 300')).map((r) => r.t);
const reports = ['sales', 'by-category', 'by-product', 'sizes-colours', 'promotions', 'codes', 'refusals', 'returning-customers', 'loyalty'];

// password reset links for a bench-only staff member (never signed in, so a reset signs nobody out)
const resetEmail = `bench-reset-${tag}@adlouni.test`;
await q("INSERT INTO staff (name, email, role, password_hash) VALUES ('Bench reset', ?, 'staff', 'x')", [resetEmail]);
const [{ id: resetStaff }] = await q('SELECT id FROM staff WHERE email = ?', [resetEmail]);
const resetTokens = Array.from({ length: N }, () => randomBytes(32).toString('base64url'));
await q('INSERT INTO password_resets (staff_id, token_hash, expires_at) VALUES ?', [resetTokens.map((t) => [resetStaff, createHash('sha256').update(t).digest(), new Date(Date.now() + 86400_000)])]);

// a phone photo (2000 x 2500 JPEG) and a wide slide picture
const photo = await sharp({ create: { width: 2000, height: 2500, channels: 3, background: { r: 120, g: 110, b: 98 } } }).jpeg({ quality: 85 }).toBuffer();
const slidePic = await sharp({ create: { width: 2400, height: 1030, channels: 3, background: { r: 60, g: 70, b: 80 } } }).jpeg({ quality: 85 }).toBuffer();
const formWith = (field, buf, fields = {}) => {
  const f = new FormData();
  f.append(field, new Blob([buf], { type: 'image/jpeg' }), 'photo.jpg');
  for (const [k, v] of Object.entries(fields)) f.append(k, String(v));
  return f;
};

// MCP: one upload link per upload request, made through the MCP tool
const mcpHeaders = { Authorization: `Bearer ${env.MCP_DEV_TOKEN}`, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' };
const mcp = (id, method, params) => ({ method: 'POST', path: '/mcp', headers: mcpHeaders, body: { jsonrpc: '2.0', id, method, params }, screen: 'claude/mcp' });

/* ----------------------------- the queue ----------------------------- */
// pools filled by creates and drained by the updates and deletes that need them
const pool = new Map();
const put = (k, v) => (pool.has(k) ? pool.get(k) : pool.set(k, []).get(k)).push(v);
const take = (k) => pool.get(k)?.shift();
const peek = (k, i) => {
  const xs = pool.get(k);
  return xs?.length ? xs[i % xs.length] : undefined;
};
let phoneSeq = Number(String(Date.now()).slice(-6));
const phone = () => `03${String(phoneSeq++ % 1_000_000).padStart(6, '0')}`;
const order = (i, screen = 'store/checkout') => ({
  method: 'POST',
  path: '/api/v1/orders',
  headers: { 'Idempotency-Key': randomUUID() },
  body: { name: 'Bench Shopper', phone: phone(), areaId: pick(areas, i), address: 'Bench street 1, building 2', items: [pick(lines, i * 7)], fillMs: 30_000 },
  screen,
  expect: [201],
});

/**
 * Each item: { side, n, make(i) -> request | null (not ready yet: try again later), done?(res, i) }.
 * Admin writes that need a record made earlier take it from a pool.
 */
const S = 'store';
const D = 'admin';
const items = [
  // ------------------------------ store ------------------------------
  { side: S, n: N, make: () => ({ path: '/api/v1/store/config', screen: 'store/home' }) },
  { side: S, n: N, make: () => ({ path: '/api/v1/store/home', screen: 'store/home' }) },
  { side: S, n: N * 2, make: (i) => ({ path: `/api/v1/products?limit=24${['', '&sort=price_asc', '&sort=price_desc', '&sort=newest', `&category=${pick(catSlugs, i)}`, '&sale=1', `&category=${pick(catSlugs, i)}&sizes=${pick(sizeSet, i).id}`, '&minPrice=2000&maxPrice=6000'][i % 8]}`, screen: ['store/shop', 'store/shop', 'store/shop', 'store/shop', 'store/c/:slug', 'store/sale', 'store/c/:slug', 'store/shop'][i % 8] }) },
  { side: S, n: N * 2, make: (i) => ({ path: `/api/v1/products/${pick(slugs, i)}`, screen: 'store/products/:slug' }) },
  { side: S, n: N, make: (i) => ({ path: `/api/v1/search?q=${encodeURIComponent(pick(['hoodie', 'black', 'linen shirt', 'jacket', 'dress', 'wool', 'jeans', 'knit'], i))}${i % 2 ? '&limit=6' : ''}`, screen: i % 2 ? 'store/home' : 'store/search' }) },
  { side: S, n: N, make: (i) => ({ path: `/api/v1/pages/${pick(pages, i)}`, screen: 'store/pages/:slug' }) },
  { side: S, n: N, make: (i) => ({ method: 'POST', path: '/api/v1/cart/quote', body: { items: [pick(lines, i), pick(lines, i + 3)], areaId: pick(areas, i), ...(i % 4 === 0 ? { code: 'WELCOME10', phone: phone() } : {}) }, screen: 'store/checkout' }) },
  { side: S, n: Math.ceil(N * 3.6), make: (i) => order(i), done: (r) => r.json?.trackingToken && put('track', r.json.trackingToken) },
  { side: S, n: N, make: (i) => ({ path: `/api/v1/orders/track/${peek('track', i) ?? pick(trackTokens, i)}`, screen: 'store/order/:token' }) },
  { side: S, n: N, make: (i) => ({ path: pick(['/', `/products/${pick(slugs, i)}`, `/c/${pick(catSlugs, i)}`, '/sale', `/pages/${pick(pages, i)}`], i), screen: 'store/html' }) },
  { side: S, n: N, make: () => ({ path: '/robots.txt', screen: 'seo' }) },
  { side: S, n: N, make: () => ({ path: '/sitemap.xml', screen: 'seo' }) },
  { side: S, n: N, make: () => ({ path: '/api/v1/health', screen: 'ops' }) },

  // ------------------------------ auth ------------------------------
  { side: D, n: N, make: () => ({ method: 'POST', path: `${A}/auth/login`, body: { email: env.OWNER_EMAIL, password: env.OWNER_PASSWORD }, screen: 'admin/login' }), done: (r) => r.headers.getSetCookie?.().length && put('sessions', r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')) },
  { side: D, n: N, who: 'none', make: () => {
    const c = take('sessions');
    return c ? { method: 'POST', path: `${A}/auth/logout`, headers: { Cookie: c }, screen: 'admin/overview' } : null;
  } },
  { side: D, n: N, make: () => ({ path: `${A}/auth/me`, screen: 'admin/overview' }) },
  { side: D, n: N, who: 'none', make: (i) => ({ method: 'POST', path: `${A}/auth/forgot`, body: { email: i % 2 ? env.OWNER_EMAIL : `nobody-${i}@adlouni.test` }, screen: 'admin/reset' }) },
  { side: D, n: N, who: 'none', make: (i) => ({ method: 'POST', path: `${A}/auth/reset`, body: { token: resetTokens[i], password: `Bench-Password-${i}-x` }, screen: 'admin/reset/:token' }) },

  // ------------------------------ overview / orders ------------------------------
  { side: D, n: N, make: () => ({ path: `${A}/reports/overview`, screen: 'admin/overview' }) },
  { side: D, n: N, make: () => ({ path: `${A}/orders/count?status=new`, screen: 'admin/overview' }) },
  { side: D, n: N, make: () => ({ path: `${A}/orders/counts`, screen: 'admin/orders' }) },
  { side: D, n: N * 2, make: (i) => ({ path: `${A}/orders?limit=50${['', '&status=new', '&status=confirmed', '&status=delivered', '&q=Bench', `&q=${1000 + (i % 900)}`, `&from=${new Date(Date.now() - 7 * 86400_000).toISOString()}`, `&from=${new Date(Date.now() - 30 * 86400_000).toISOString()}&status=shipped`][i % 8]}`, screen: 'admin/orders' }) },
  { side: D, n: N, make: (i) => ({ path: `${A}/orders/${pick(orderIds, i)}`, screen: 'admin/orders/:id' }) },
  { side: D, n: N, make: (i) => ({ path: `${A}/orders/${pick(orderIds, i)}/whatsapp${i % 2 ? '?template=shipped' : ''}`, screen: 'admin/orders/:id' }) },
  { side: D, n: N, make: (i) => ({ path: `${A}/orders/slips/print?ids=${[0, 1, 2, 3, 4].map((k) => pick(orderIds, i + k)).join(',')}`, screen: 'admin/orders/print' }) },
  // the order pipeline: confirm -> ship -> deliver -> return, on orders the shoppers above placed
  { side: D, n: N, make: () => {
    const id = takeNewOrder();
    return id ? { method: 'POST', path: `${A}/orders/${id}/status`, body: { to: 'confirmed' }, screen: 'admin/orders/:id', id } : null;
  }, done: (r, i, req) => r.status === 200 && put('confirmed', req.id) },
  { side: D, n: N, make: () => {
    const id = take('confirmed');
    return id ? { method: 'POST', path: `${A}/orders/${id}/status`, body: { to: 'shipped', courierName: 'Bench courier' }, screen: 'admin/orders/:id', id } : null;
  }, done: (r, i, req) => r.status === 200 && put('shipped', req.id) },
  { side: D, n: N, make: () => {
    const id = take('shipped');
    return id ? { method: 'POST', path: `${A}/orders/${id}/status`, body: { to: 'delivered' }, screen: 'admin/orders/:id', id } : null;
  }, done: (r, i, req) => r.status === 200 && put('delivered', req.id) },
  { side: D, n: N, make: () => {
    const id = take('delivered');
    if (!id) return null;
    return { method: 'GET', path: `${A}/orders/${id}`, screen: 'admin/orders/:id', id, then: 'return' };
  }, done: (r, i, req) => {
    const it = r.json?.items?.[0];
    if (it) put('returnable', { id: req.id, item: it.id });
  } },
  { side: D, n: N, make: () => {
    const x = take('returnable');
    return x ? { method: 'POST', path: `${A}/orders/${x.id}/returns`, body: { kind: 'return', reason: 'Too big', items: [{ orderItemId: x.item, qty: 1, restock: true }] }, screen: 'admin/orders/:id', expect: [200, 201] } : null;
  } },
  { side: D, n: N, make: () => {
    const a = takeNewOrder();
    return a ? { method: 'POST', path: `${A}/orders/bulk-status`, body: { ids: [a], to: 'cancelled', reason: 'Customer asked' }, screen: 'admin/orders' } : null;
  } },
  { side: D, n: N, make: (i) => {
    const id = takeNewOrder();
    return id ? { method: 'PATCH', path: `${A}/orders/${id}`, body: { items: [pick(lines, i + 11)], address: `Bench street ${i}, floor 3` }, screen: 'admin/orders/:id' } : null;
  } },

  // ------------------------------ customers ------------------------------
  { side: D, n: N, make: (i) => ({ path: `${A}/customers?limit=50${['', '&q=03', '&filter=returning', '&filter=inactive', '&filter=blocked'][i % 5]}`, screen: 'admin/customers' }) },
  { side: D, n: N, make: (i) => ({ path: `${A}/customers/${pick(customerIds, i)}`, screen: 'admin/customers/:id' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/customers/${pick(customerIds, i)}/block`, body: { reason: 'Bench' }, screen: 'admin/customers/:id', expect: [200, 409] }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/customers/${pick(customerIds, i)}/unblock`, screen: 'admin/customers/:id', expect: [200, 409] }) },

  // ------------------------------ products ------------------------------
  { side: D, n: N * 2, make: (i) => ({ path: `${A}/products?limit=50${['', '&q=hoodie', '&status=published', '&lowStock=true', `&category=${pick(catIds, i)}`, '&featured=true', '&status=draft', '&q=bench'][i % 8]}`, screen: i % 5 === 4 ? 'admin/promotions/:id' : 'admin/products' }) },
  { side: D, n: N, make: (i) => ({ path: `${A}/products/${pick(productIds, i)}`, screen: 'admin/products/:id' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/products`, body: { title: `Bench tee ${tag} ${i}`, categoryId: pick(catIds, i), sizeSetId: clothingSet, priceCents: 2500 + (i % 30) * 100, sizeIds: sizeSet.slice(0, 4).map((s) => s.id), colours: [{ name: 'Bench black', hex: '#111111' }, { name: 'Bench sand', hex: '#D8C9B0' }] }, screen: 'admin/products/new', expect: [201] }), done: (r) => r.json?.id && put('products', r.json) },
  { side: D, n: N, make: (i) => {
    const p = peek('products', i);
    return p ? { method: 'PATCH', path: `${A}/products/${p.id}`, body: { priceCents: 3000 + (i % 20) * 100, description: `Bench description ${i}` }, screen: 'admin/products/:id' } : null;
  } },
  { side: D, n: N, make: (i) => {
    const p = peek('products', i);
    return p ? { method: 'PUT', path: `${A}/products/${p.id}/sizes`, body: { sizeIds: sizeSet.slice(0, 4 + (i % 2)).map((s) => s.id) }, screen: 'admin/products/:id', expect: [200, 409] } : null;
  } },
  { side: D, n: N, make: (i) => {
    const p = peek('products', i);
    return p ? { method: 'PUT', path: `${A}/products/${p.id}/stock`, body: { items: p.colours.flatMap((c) => p.sizes.slice(0, 2).map((s) => ({ colourId: c.id, sizeId: s.id, set: 20 + (i % 10) }))) }, screen: 'admin/products/:id' } : null;
  } },
  { side: D, n: N, make: (i) => {
    const p = peek('products', i);
    return p ? { method: 'POST', path: `${A}/products/${p.id}/colours`, body: { name: `Bench ${i}`, hex: '#6B6F4E' }, screen: 'admin/products/:id', expect: [200, 201], pid: p.id } : null;
  }, done: (r, i, req) => {
    const c = r.json?.colours?.find((x) => x.name === `Bench ${i}`);
    if (c) put('colours', { pid: req.pid, id: c.id });
  } },
  { side: D, n: N, make: (i) => {
    const c = peek('colours', i);
    return c ? { method: 'PATCH', path: `${A}/products/${c.pid}/colours/${c.id}`, body: { hex: i % 2 ? '#BBB4A8' : '#6B6F4E' }, screen: 'admin/products/:id' } : null;
  } },
  { side: D, n: N, after: 'PATCH colours', make: () => {
    const c = take('colours');
    return c ? { method: 'DELETE', path: `${A}/products/${c.pid}/colours/${c.id}`, screen: 'admin/products/:id', expect: [200, 204] } : null;
  } },
  { side: D, n: N, make: (i) => {
    const p = peek('products', i);
    return p ? { method: 'POST', path: `${A}/products/${p.id}/duplicate`, screen: 'admin/products/:id', expect: [201] } : null;
  } },
  { side: D, n: N, make: (i) => {
    const p = peek('products', i);
    return p ? { method: 'POST', path: `${A}/products/bulk`, body: { ids: [p.id], action: i % 2 ? 'feature' : 'unfeature' }, screen: 'admin/products' } : null;
  } },
  { side: D, n: N, make: (i) => {
    const p = peek('products', i);
    return p ? { method: 'POST', path: `${A}/products/${p.id}/photos`, form: formWith('files', photo, { colourId: p.colours[0].id }), screen: 'admin/products/:id', expect: [201], pid: p.id } : null;
  }, done: (r, i, req) => r.json?.photos?.length && put('photos', { pid: req.pid, ids: r.json.photos.map((x) => x.id) }) },
  { side: D, n: N, make: (i) => {
    const x = peek('photos', i);
    return x ? { method: 'PUT', path: `${A}/products/${x.pid}/photos/order`, body: { ids: [...x.ids].reverse() }, screen: 'admin/products/:id', expect: [200, 204, 422] } : null;
  } },
  { side: D, n: N, make: (i) => {
    const x = peek('photos', i);
    return x ? { method: 'PATCH', path: `${A}/products/${x.pid}/photos/${x.ids[0]}`, body: { isCover: true }, screen: 'admin/products/:id', expect: [200, 404] } : null;
  } },
  { side: D, n: N, make: () => {
    const x = take('photos');
    return x ? { method: 'DELETE', path: `${A}/products/${x.pid}/photos/${x.ids.at(-1)}`, screen: 'admin/products/:id', expect: [200, 204, 404] } : null;
  } },

  // ------------------------------ catalogue ------------------------------
  { side: D, n: N, make: () => ({ path: `${A}/categories`, screen: 'admin/categories' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/categories`, body: { name: `Bench ${tag} ${i}`, isVisible: false }, screen: 'admin/categories', expect: [201] }), done: (r) => r.json?.id && put('cats', r.json.id) },
  { side: D, n: N, make: (i) => {
    const id = peek('cats', i);
    return id ? { method: 'PATCH', path: `${A}/categories/${id}`, body: { name: `Bench ${tag} ${i} renamed` }, screen: 'admin/categories', expect: [200, 409] } : null;
  } },
  { side: D, n: N, make: () => ({ method: 'PUT', path: `${A}/categories/order`, body: { ids: catIds }, screen: 'admin/categories', expect: [200, 204] }) },
  { side: D, n: N, make: () => ({ path: `${A}/size-sets`, screen: 'admin/sizes' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/size-sets`, body: { name: `Bench ${tag} ${i}`, sizes: ['A', 'B'] }, screen: 'admin/sizes', expect: [201] }), done: (r) => r.json?.id && put('sets', r.json) },
  { side: D, n: N, make: (i) => {
    const s = peek('sets', i);
    return s ? { method: 'POST', path: `${A}/size-sets/${s.id}/sizes`, body: { label: `X${i}` }, screen: 'admin/sizes', expect: [200, 201] } : null;
  } },
  { side: D, n: N, make: (i) => {
    const s = peek('sets', i);
    return s ? { method: 'PATCH', path: `${A}/size-sets/${s.id}`, body: { name: `Bench ${tag} ${s.id} v${i}` }, screen: 'admin/sizes' } : null;
  } },
  { side: D, n: N, make: (i) => {
    const s = peek('sets', i);
    return s ? { method: 'PATCH', path: `${A}/size-sets/${s.id}/sizes/${s.sizes[0].id}`, body: { label: `A${i}` }, screen: 'admin/sizes', expect: [200, 409] } : null;
  } },
  { side: D, n: N, make: (i) => {
    const s = peek('sets', i);
    return s ? { method: 'PUT', path: `${A}/size-sets/${s.id}/order`, body: { ids: s.sizes.map((x) => x.id).reverse() }, screen: 'admin/sizes', expect: [200, 204] } : null;
  } },
  { side: D, n: N, make: () => ({ path: `${A}/size-charts`, screen: 'admin/sizes' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/size-charts`, body: { name: `Bench ${tag} ${i}`, table: { columns: ['Chest', 'Length'], rows: [{ size: 'S', values: ['50', '70'] }, { size: 'M', values: ['53', '72'] }] } }, screen: 'admin/sizes', expect: [201] }), done: (r) => r.json?.id && put('charts', r.json.id) },
  { side: D, n: N, make: (i) => {
    const id = peek('charts', i);
    return id ? { method: 'PATCH', path: `${A}/size-charts/${id}`, body: { name: `Bench ${tag} chart ${id} v${i}`, table: { columns: ['Chest'], rows: [{ size: 'S', values: [String(48 + (i % 5))] }] } }, screen: 'admin/sizes' } : null;
  } },

  // ------------------------------ content ------------------------------
  { side: D, n: N, make: () => ({ path: `${A}/home-slides`, screen: 'admin/home-page' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/home-slides`, form: formWith('image', slidePic, { title: `Bench slide ${i}`, isActive: 'false' }), screen: 'admin/home-page', expect: [201] }), done: (r) => r.json?.id && put('slides', r.json.id) },
  { side: D, n: N, make: (i) => {
    const id = peek('slides', i);
    if (!id) return null;
    const f = new FormData();
    f.append('title', `Bench slide ${id} v${i}`);
    return { method: 'PATCH', path: `${A}/home-slides/${id}`, form: f, screen: 'admin/home-page', expect: [200, 404] };
  } },
  { side: D, n: N, make: (i) => {
    const xs = pool.get('slides') ?? [];
    return xs.length >= 2 ? { method: 'PUT', path: `${A}/home-slides/order`, body: { ids: xs.slice(i % Math.max(1, xs.length - 10), (i % Math.max(1, xs.length - 10)) + 10) }, screen: 'admin/home-page', expect: [200, 204] } : null;
  } },
  { side: D, n: N, make: () => {
    const id = take('slides');
    return id ? { method: 'DELETE', path: `${A}/home-slides/${id}`, screen: 'admin/home-page', expect: [200, 204] } : null;
  } },
  { side: D, n: N, make: () => ({ path: `${A}/pages`, screen: 'admin/pages' }) },
  { side: D, n: N, make: (i) => ({ path: `${A}/pages/${pick(pageIds, i)}`, screen: 'admin/pages' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/pages`, body: { slug: `bench-${tag}-${i}`, title: `Bench page ${i}`, bodyMarkdown: '# Bench\n\nA page.' }, screen: 'admin/pages', expect: [201] }), done: (r) => r.json?.id && put('pages', r.json.id) },
  { side: D, n: N, make: (i) => {
    const id = peek('pages', i);
    return id ? { method: 'PATCH', path: `${A}/pages/${id}`, body: { bodyMarkdown: `# Bench\n\nVersion ${i}.` }, screen: 'admin/pages', expect: [200, 404] } : null;
  } },
  { side: D, n: N, make: () => {
    const id = take('pages');
    return id ? { method: 'DELETE', path: `${A}/pages/${id}`, screen: 'admin/pages', expect: [200, 204] } : null;
  } },
  { side: D, n: N, make: () => ({ path: `${A}/settings`, screen: 'admin/settings' }) },
  { side: D, n: N, make: (i) => ({ method: 'PATCH', path: `${A}/settings`, body: { lowStockThreshold: 3 + (i % 2) }, screen: 'admin/settings' }) },
  { side: D, n: N, make: () => ({ path: `${A}/delivery-areas`, screen: 'admin/delivery' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/delivery-areas`, body: { name: `Bench ${tag} ${i}`, feeCents: 300, isActive: false }, screen: 'admin/delivery', expect: [201] }), done: (r) => r.json?.id && put('areas', r.json.id) },
  { side: D, n: N, make: (i) => {
    const id = peek('areas', i);
    return id ? { method: 'PATCH', path: `${A}/delivery-areas/${id}`, body: { feeCents: 300 + (i % 5) * 50 }, screen: 'admin/delivery' } : null;
  } },
  { side: D, n: N, make: () => ({ method: 'PUT', path: `${A}/delivery-areas/order`, body: { ids: [...areas, ...(pool.get('areas') ?? []).slice(0, 150)] }, screen: 'admin/delivery', expect: [200, 204] }) },
  { side: D, n: N, make: (i) => ({ path: `${A}/activity?limit=50${['', '&entity=order', '&entity=product', `&from=${new Date(Date.now() - 7 * 86400_000).toISOString()}`][i % 4]}`, screen: 'admin/activity' }) },

  // ------------------------------ promotions / codes / loyalty ------------------------------
  { side: D, n: N, make: () => ({ path: `${A}/promotions`, screen: 'admin/promotions' }) },
  { side: D, n: N, make: (i) => ({ path: `${A}/promotions/${pick(promoIds, i)}`, screen: 'admin/promotions/:id' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/promotions/preview`, body: { name: 'x', kind: 'percent', value: 15, target: i % 2 ? 'categories' : 'store', categoryIds: [pick(catIds, i)], startsAt: new Date().toISOString() }, screen: 'admin/promotions/:id' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/promotions`, body: { name: `Bench ${tag} ${i}`, kind: 'percent', value: 10, target: 'products', productIds: [pick(productIds, i)], startsAt: new Date(Date.now() + 60 * 86400_000).toISOString() }, screen: 'admin/promotions/:id', expect: [201] }), done: (r) => r.json?.id && put('promos', { id: r.json.id, etag: r.headers.get('etag') }) },
  { side: D, n: N, make: (i) => {
    const p = peek('promos', i);
    return p ? { method: 'PATCH', path: `${A}/promotions/${p.id}`, body: { name: `Bench ${tag} promo ${p.id} v${i}` }, screen: 'admin/promotions/:id' } : null;
  } },
  { side: D, n: N, make: (i) => {
    const p = peek('promos', i);
    return p ? { method: 'POST', path: `${A}/promotions/${p.id}/pause`, screen: 'admin/promotions', expect: [200, 409] } : null;
  } },
  { side: D, n: N, make: (i) => {
    const p = peek('promos', i);
    return p ? { method: 'POST', path: `${A}/promotions/${p.id}/resume`, screen: 'admin/promotions', expect: [200, 409] } : null;
  } },
  { side: D, n: N, make: () => {
    const p = take('promos');
    return p ? { method: 'POST', path: `${A}/promotions/${p.id}/end`, screen: 'admin/promotions', expect: [200, 409] } : null;
  } },
  { side: D, n: N, make: (i) => ({ path: `${A}/codes?limit=50${['', '&status=active', '&source=loyalty', '&q=GIFT', '&sent=false'][i % 5]}`, screen: 'admin/codes' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/codes`, body: { code: `B${tag}${i}`.toUpperCase(), kind: 'percent', value: 10, maxUsesPerPhone: 1 }, screen: 'admin/codes', expect: [201] }), done: (r) => r.json?.id && put('codes', r.json.id) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/codes/bulk`, body: { prefix: `B${(i % 1e6).toString(36)}`.toUpperCase().slice(0, 12), count: 20, kind: 'fixed', value: 500 }, screen: 'admin/codes', expect: [201] }) },
  { side: D, n: N, make: (i) => {
    const id = peek('codes', i);
    return id ? { method: 'PATCH', path: `${A}/codes/${id}`, body: { status: i % 2 ? 'disabled' : 'active' }, screen: 'admin/codes' } : null;
  } },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/codes/${pick(personalCodes, i)}/send`, screen: 'admin/codes' }) },
  { side: D, n: N, make: () => ({ path: `${A}/loyalty/rules`, screen: 'admin/loyalty' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/loyalty/rules`, body: { name: `Bench ${tag} ${i}`, kind: 'next_order', rewardKind: 'percent', rewardValue: 5, isActive: false }, screen: 'admin/loyalty', expect: [201] }), done: (r) => r.json?.id && put('rules', r.json.id) },
  { side: D, n: N, make: (i) => {
    const id = peek('rules', i);
    return id ? { method: 'PUT', path: `${A}/loyalty/rules/${id}`, body: { name: `Bench ${tag} rule ${id}`, kind: 'next_order', rewardKind: 'percent', rewardValue: 5 + (i % 5), isActive: false }, screen: 'admin/loyalty' } : null;
  } },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/loyalty/campaigns/preview`, body: { filter: [{ minDeliveredOrders: 3 }, { minSpentCents: 30000 }, { inactiveDays: 60 }, { areaId: pick(areas, i) }][i % 4] }, screen: 'admin/loyalty' }) },
  { side: D, n: N, make: () => ({ path: `${A}/loyalty/campaigns`, screen: 'admin/loyalty' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/loyalty/campaigns`, body: { name: `Bench ${tag} ${i}`, filter: { minDeliveredOrders: 4 }, rewardKind: 'percent', rewardValue: 10, validDays: 14, codeMode: i % 3 ? 'personal' : 'shared', ...(i % 3 ? {} : { sharedCode: `BC${tag}${i}`.toUpperCase() }), sendEmail: i % 2 === 0 }, screen: 'admin/loyalty', expect: [202] }), done: (r) => r.json?.id && put('campaigns', r.json.id) },
  { side: D, n: N, make: (i) => {
    const id = peek('campaigns', i);
    return id ? { path: `${A}/loyalty/campaigns/${id}?limit=50${['', '&channel=whatsapp', '&status=sent', '&channel=email&status=pending'][i % 4]}`, screen: 'admin/loyalty', id } : null;
  }, done: (r, i, req) => {
    const rec = r.json?.recipients?.find((x) => x.channel === 'whatsapp' && x.code);
    if (rec) put('recipients', { id: req.id, rid: rec.id });
  } },
  { side: D, n: N, make: (i) => {
    const id = peek('campaigns', i);
    return id ? { method: 'POST', path: `${A}/loyalty/campaigns/${id}/retry`, screen: 'admin/loyalty', expect: [202, 409] } : null;
  } },
  { side: D, n: N, make: (i) => {
    const x = peek('recipients', i);
    return x ? { method: 'POST', path: `${A}/loyalty/campaigns/${x.id}/recipients/${x.rid}/whatsapp`, screen: 'admin/loyalty' } : null;
  } },
  { side: D, n: N, make: (i) => {
    const id = peek('cats', i);
    return id ? { method: 'PUT', path: `${A}/categories/${id}/image`, form: formWith('image', photo), screen: 'admin/categories' } : null;
  } },
  { side: D, n: N, after: 'PUT image', make: (i) => {
    const id = peek('cats', i + 7);
    return id ? { method: 'DELETE', path: `${A}/categories/${id}/image`, screen: 'admin/categories', expect: [200, 204] } : null;
  } },
  { side: D, n: N, make: () => ({ path: `${A}/settings/email`, screen: 'admin/settings' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/settings/email/test`, body: { to: `bench-${i}@adlouni.test` }, screen: 'admin/settings' }) },
  { side: S, n: N, make: (i) => {
    const c = pick(customerIds, i);
    return { method: i % 2 ? 'POST' : 'GET', path: `/api/v1/unsubscribe?c=${c}&t=${unsubscribeToken(c)}`, screen: 'store/unsubscribe' };
  } },

  // ------------------------------ reports ------------------------------
  ...reports.map((name) => ({ side: D, n: Math.ceil(N / 3), make: (i) => ({ path: `${A}/reports/${name}${['', '?from=2026-08-01&to=2026-11-30', '?format=csv'][i % 3]}`, screen: 'admin/reports/:name' }) })),

  // ------------------------------ staff ------------------------------
  { side: D, n: N, make: () => ({ path: `${A}/staff`, screen: 'admin/staff' }) },
  { side: D, n: N, make: (i) => ({ path: `${A}/staff/${pick(staffIds, i)}`, screen: 'admin/staff' }) },
  { side: D, n: N, make: (i) => ({ method: 'POST', path: `${A}/staff`, body: { name: `Bench ${i}`, email: `bench-${tag}-${i}@adlouni.test`, permissions: { orders: 'edit', products: 'view' } }, screen: 'admin/staff', expect: [201] }), done: (r) => r.json?.id && put('staff', r.json.id) },
  { side: D, n: N, make: (i) => {
    const id = peek('staff', i);
    return id ? { method: 'PATCH', path: `${A}/staff/${id}`, body: { name: `Bench person ${i}`, permissions: { orders: i % 2 ? 'view' : 'edit' } }, screen: 'admin/staff' } : null;
  } },

  // ------------------------------ Claude (MCP) ------------------------------
  { side: D, n: N, who: 'none', make: (i) => mcp(i, ...[['tools/list', {}], ['tools/call', { name: 'get_overview', arguments: {} }], ['tools/call', { name: 'find_orders', arguments: { status: 'new' } }], ['tools/call', { name: 'find_products', arguments: { q: 'hoodie' } }]][i % 4]) },
  { side: D, n: N, who: 'none', make: (i) => {
    const p = peek('products', i);
    return p ? mcp(i, 'tools/call', { name: 'create_photo_upload_link', arguments: { productId: p.id } }) : null;
  }, done: (r) => {
    const text = r.json?.result?.content?.map((c) => c.text ?? '').join(' ') ?? '';
    const m = /\/upload\/([A-Za-z0-9._-]+)/.exec(text);
    if (m) put('upload', m[1]);
  } },
  { side: D, n: N, who: 'none', make: (i) => {
    const t = peek('upload', i);
    return t ? { path: `/upload/${t}`, screen: 'claude/upload' } : null;
  } },
  { side: D, n: N, who: 'none', make: () => {
    const t = take('upload');
    return t ? { method: 'POST', path: `/upload/${t}`, form: formWith('files', photo), screen: 'claude/upload', expect: [201] } : null;
  } },
];

// new orders placed by the bench's shoppers, for the staff to work on
// (a set of ids already handed out, not "id > last seen": orders placed at the same moment commit
// out of id order, and a lower id that committed late was never picked up: 293 skipped requests)
const newOrdersSeen = new Set();
let refilling = false;
async function refillNewOrders() {
  if (refilling) return;
  refilling = true;
  try {
    const rows = await q("SELECT id FROM orders WHERE status = 'new' AND name = 'Bench Shopper' ORDER BY id LIMIT 5000");
    for (const r of rows) {
      if (newOrdersSeen.has(r.id)) continue;
      newOrdersSeen.add(r.id);
      put('new', r.id);
    }
  } finally {
    refilling = false;
  }
}
function takeNewOrder() {
  return take('new');
}

/* ----------------------------- run it ----------------------------- */
const queues = { store: [], admin: [] };
for (const it of items) {
  if (ONLY && it.side !== ONLY) continue;
  if (SKIP && SKIP.test(it.make.toString())) continue;
  for (let i = 0; i < it.n; i++) queues[it.side].push({ it, i, tries: 0 });
}
for (const k of Object.keys(queues)) {
  const xs = queues[k];
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
}
const total = queues.store.length + queues.admin.length;
console.log(`${queues.store.length} store and ${queues.admin.length} dashboard requests queued; ${STORE_USERS} shoppers and ${STAFF} staff at once`);
let sent = 0;
let skipped = 0;
const t0 = performance.now();
const refill = setInterval(() => void refillNewOrders(), 500);
async function worker(side, who) {
  const xs = queues[side];
  while (xs.length) {
    const job = xs.shift();
    const req = job.it.make(job.i);
    if (!req) {
      // what it needs is not made yet: try again later, give up after many tries
      if (++job.tries > 400) skipped++;
      else {
        xs.push(job);
        if (xs.every((j) => j.tries > 0)) await new Promise((r) => setTimeout(r, 100));
      }
      continue;
    }
    const res = await call(req, job.it.who === 'none' ? null : who);
    sent++;
    if (sent % 5000 === 0) console.log(`  ${sent}/${total} in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
    job.it.done?.(res, job.i, req);
  }
}
await refillNewOrders();
await Promise.all([...Array.from({ length: STORE_USERS }, () => worker('store', null)), ...staffSessions.map((s) => worker('admin', s))]);
clearInterval(refill);
// Saving Gmail settings switches mail to Gmail, so it runs alone at the end, after every
// background campaign is done, and each save is undone straight away: no mail can go out
// through Gmail (nothing sends while this runs).
if (!ONLY || ONLY === 'admin') {
  for (let w = 0; w < 600; w++) {
    const busy = await q("SELECT COUNT(*) n FROM campaigns WHERE status IN ('queued', 'issuing', 'sending')");
    if (!Number(busy[0].n)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  for (let i = 0; i < N; i++) {
    await call({ method: 'PUT', path: `${A}/settings/email`, body: { gmailAddress: 'bench.shop@gmail.com', fromName: 'Bench', appPassword: 'abcdabcdabcdabcd' }, screen: 'admin/settings' }, owner);
    await call({ method: 'DELETE', path: `${A}/settings/email`, screen: 'admin/settings' }, owner);
    sent += 2;
  }
}
const secs = (performance.now() - t0) / 1000;
clientLog.end();
await db.end();
console.log(`\n${sent} requests in ${secs.toFixed(0)} s (${(sent / secs).toFixed(0)}/s); ${failures} unexpected answers; ${skipped} skipped (nothing to work on)`);
console.log(`client log: perf/logs/${RUN}.client.jsonl`);
process.exit(failures || skipped ? 1 : 0);
