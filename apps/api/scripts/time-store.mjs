// Times every store endpoint against the 100 ms target (store plan section 5).
// Reports the first (cold) call and the median of 9 warm calls; exits 1 if a median is >= 100 ms.
//   node scripts/time-store.mjs [http://127.0.0.1:4000]
const B = `${process.argv[2] ?? 'http://127.0.0.1:4000'}/api/v1`;
const get = (p) => fetch(B + p).then((r) => r.json());

const list = await get('/products?category=t-shirts&limit=24');
let product;
for (const c of list.items) {
  const p = await get(`/products/${c.slug}`);
  if (p.availability.some((a) => a.inStock)) {
    product = p;
    break;
  }
}
const a = product.availability.find((x) => x.inStock);
const quote = { items: [{ productId: product.id, colourId: a.colourId, sizeId: a.sizeId, qty: 1 }], areaId: (await get('/store/config')).deliveryAreas[0].id };

const eps = [
  ['GET', '/store/config'],
  ['GET', '/store/home'],
  ['GET', '/products?limit=24'],
  ['GET', '/products?sort=price_asc&limit=24'],
  ['GET', '/products?sort=price_desc&limit=24'],
  ['GET', '/products?category=jackets&limit=24'],
  ['GET', '/products?sale=1&limit=24'],
  ['GET', '/products?sizes=2,3&colours=Black&limit=24'],
  ['GET', '/products?minPrice=1000&maxPrice=3000&limit=24'],
  ['GET', `/products/${product.slug}`],
  ['GET', '/search?q=jacket'],
  ['GET', '/search?q=boxy%20tee&limit=6'],
  ['GET', '/pages/delivery'],
  ['POST', '/cart/quote', quote],
  ['POST', '/cart/quote', { ...quote, code: 'NOPE-0000' }],
];

let slow = 0;
for (const [m, p, body] of eps) {
  const t = [];
  for (let i = 0; i < 10; i++) {
    const s = performance.now();
    const r = await fetch(B + p, { method: m, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    await r.arrayBuffer();
    if (!r.ok) throw new Error(`${m} ${p} -> ${r.status}`);
    t.push(performance.now() - s);
  }
  const first = t[0];
  const warm = t.slice(1).sort((x, y) => x - y);
  const med = warm[Math.floor(warm.length / 2)];
  const p95 = warm[warm.length - 1];
  if (med >= 100) slow++;
  console.log(`${med.toFixed(1).padStart(6)} ms median  ${p95.toFixed(1).padStart(6)} max  ${first.toFixed(1).padStart(6)} first   ${m} ${p}${body?.code ? ' (with code)' : ''}`);
}
console.log(slow ? `\n${slow} endpoint(s) over 100 ms` : '\nall store endpoints under 100 ms');
process.exit(slow ? 1 : 0);
