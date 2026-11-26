/**
 * DEV ONLY: replaces the development database with a realistic, fully consistent demo store
 * so every dashboard screen has something believable to show.
 *
 *   npx tsx --env-file=.env scripts/seed-showcase.ts --photos <folder of Unsplash jpgs>
 *
 * What it does
 *  1. Empties every business table (the owner account is kept; other staff are replaced).
 *  2. Creates settings, pages, size sets and charts, delivery areas, staff, loyalty rules,
 *     categories and ~50 products with real photos, colours and stock.
 *  3. Replays ~4 months of trading on a simulated clock through the real services
 *     (placeOrder, changeStatus, recordReturn, insertPersonalCode), so stock, customers,
 *     codes, redemptions, loyalty rewards, history and the activity log all agree.
 *     The JS clock is faked and MySQL's clock follows it (SET TIMESTAMP on the one pooled
 *     connection), so every created_at is the simulated time.
 *  4. Sets realistic stock levels, expires old codes and rebuilds the report roll-ups.
 *
 * Demo staff logins (development only): rana@adlouni.test and karim@adlouni.test,
 * password STAFF_PASSWORD below. The owner login from .env is unchanged.
 */
import { randomUUID } from 'node:crypto';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const STAFF_PASSWORD = 'Demo-Staff-2026';

process.env.DB_POOL_SIZE = '1'; // one connection, so SET TIMESTAMP applies to every statement
process.env.JOBS_ENABLED = 'false';

/* --------------------------------- clock --------------------------------- */
const RealDate = Date;
let simNow: number | null = null;
class SimDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(simNow ?? RealDate.now());
    // @ts-expect-error pass-through of Date's overloads
    else super(...args);
  }
  static now() {
    return simNow ?? RealDate.now();
  }
}
(globalThis as { Date: DateConstructor }).Date = SimDate as unknown as DateConstructor;

/* --------------------------------- random -------------------------------- */
let seedState = 20261126;
function rand() {
  seedState |= 0;
  seedState = (seedState + 0x6d2b79f5) | 0;
  let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (a: number, b: number) => a + rand() * (b - a);
const int = (a: number, b: number) => Math.floor(between(a, b + 1));
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const chance = (p: number) => rand() < p;
function weighted<T>(xs: readonly T[], w: (x: T) => number): T {
  const total = xs.reduce((s, x) => s + w(x), 0);
  let r = rand() * total;
  for (const x of xs) if ((r -= w(x)) <= 0) return x;
  return xs[xs.length - 1]!;
}

const H = 3600_000;
const D = 24 * H;
const NOW = RealDate.now();
const dollars = (n: number) => Math.round(n * 100);

async function main() {
  const photosArg = process.argv.indexOf('--photos');
  if (photosArg < 0) throw new Error('pass --photos <folder>');
  const photoDir = resolve(process.argv[photosArg + 1]!);

  const { config } = await import('../src/config.ts');
  if (config.NODE_ENV === 'production') throw new Error('showcase data is for development only');
  const { sql } = await import('kysely');
  const mysql = await import('mysql2/promise');
  const sharp = (await import('sharp')).default;
  const { db, dbRo, closeDb } = await import('../src/db/index.ts');
  const { cache } = await import('../src/lib/cache.ts');
  const { processImage } = await import('../src/lib/images.ts');
  const { logActivity } = await import('../src/lib/audit.ts');
  const { hashPassword } = await import('../src/modules/auth.ts');
  const { placeOrder, _resetPhoneLimiter } = await import('../src/services/checkout.ts');
  const { changeStatus, recordReturn } = await import('../src/services/orders.ts');
  const { insertPersonalCode } = await import('../src/services/loyalty.ts');
  const { rollUp } = await import('../src/services/reports.ts');
  const { jobs } = await import('../src/jobs/index.ts');
  const { localDay, addDays } = await import('../src/lib/time.ts');
  const { PRODUCTS, CATEGORIES, SLIDE_PHOTOS } = await import('./showcase/catalog.ts');
  const P = await import('./showcase/people.ts');

  const at = async (t: number) => {
    simNow = t;
    await sql`SET TIMESTAMP = ${Number((t / 1000).toFixed(3))}`.execute(db);
  };

  /* ------------------------------- 1. wipe ------------------------------- */
  console.log('wiping development data…');
  const admin = await mysql.createConnection({ uri: process.env.DATABASE_ADMIN_URL!, multipleStatements: true });
  const KEEP = new Set(['schema_migrations', 'staff', 'counters', 'job_locks']);
  const [tables] = (await admin.query('SHOW TABLES')) as unknown as [Array<Record<string, string>>];
  const names = tables.map((r) => Object.values(r)[0]!).filter((n) => !KEEP.has(n));
  await admin.query(`SET FOREIGN_KEY_CHECKS = 0; ${names.map((n) => `TRUNCATE TABLE \`${n}\`;`).join(' ')} SET FOREIGN_KEY_CHECKS = 1;`);
  const ownerEmail = (process.env.OWNER_EMAIL ?? 'owner@adlouni.test').toLowerCase();
  await admin.query('DELETE FROM staff WHERE email <> ?', [ownerEmail]);
  await admin.query("UPDATE counters SET value = 1040 WHERE name = 'order_number'");
  await admin.query("INSERT IGNORE INTO counters (name, value) VALUES ('order_number', 1040)");
  await admin.end();
  if (config.MEDIA_DRIVER === 'local') {
    for (const f of ['products', 'categories', 'slides']) await rm(join(resolve(config.MEDIA_DIR), f), { recursive: true, force: true });
  }

  /* --------------------------- photos on disk ---------------------------- */
  const files = new Set(await readdir(photoDir));
  const photoCache = new Map<string, Buffer>();
  async function photo(id: string, shape: 'portrait' | 'tall' | 'wide'): Promise<Buffer> {
    const k = `${id}:${shape}`;
    if (photoCache.has(k)) return photoCache.get(k)!;
    if (!files.has(`${id}.jpg`)) throw new Error(`missing photo ${id}.jpg in ${photoDir}`);
    const raw = await readFile(join(photoDir, `${id}.jpg`));
    const size = shape === 'portrait' ? { width: 1280, height: 1600 } : shape === 'tall' ? { width: 1200, height: 1600 } : { width: 2400, height: 1030 };
    const out = await sharp(raw).resize({ ...size, fit: 'cover', position: sharp.strategy.attention }).jpeg({ quality: 90 }).toBuffer();
    photoCache.set(k, out);
    return out;
  }

  /* ---------------------------- 2. foundations --------------------------- */
  const T0 = NOW - 165 * D;
  await at(T0);
  const owner = await db.selectFrom('staff').select('id').where('email', '=', ownerEmail).executeTakeFirst();
  let ownerId: number;
  if (owner) {
    ownerId = owner.id;
    await db.updateTable('staff').set({ name: 'Hadi Adlouni' }).where('id', '=', ownerId).execute();
  } else {
    const r = await db.insertInto('staff').values({ name: 'Hadi Adlouni', email: ownerEmail, role: 'owner', password_hash: await hashPassword(process.env.OWNER_PASSWORD ?? 'ChangeMe-Owner-1') }).executeTakeFirstOrThrow();
    ownerId = Number(r.insertId);
  }
  const ownerActor = { type: 'staff' as const, staffId: ownerId };

  await at(T0 + 3 * D);
  const pw = await hashPassword(STAFF_PASSWORD);
  const mkStaff = async (name: string, email: string, perms: Array<[string, 'view' | 'edit']>) => {
    const r = await db.insertInto('staff').values({ name, email, role: 'staff', password_hash: pw }).executeTakeFirstOrThrow();
    const id = Number(r.insertId);
    await db.insertInto('staff_permissions').values(perms.map(([area, level]) => ({ staff_id: id, area: area as 'orders', level }))).execute();
    await logActivity(db, ownerActor, 'staff', id, 'create', undefined, { name, email, permissions: Object.fromEntries(perms) });
    return id;
  };
  const ranaId = await mkStaff('Rana Khoury', 'rana@adlouni.test', [['orders', 'edit'], ['customers', 'edit'], ['delivery', 'edit'], ['codes_loyalty', 'edit'], ['products', 'view'], ['reports', 'view']]);
  const karimId = await mkStaff('Karim Haddad', 'karim@adlouni.test', [['products', 'edit'], ['catalog', 'edit'], ['content', 'edit'], ['promotions', 'edit'], ['orders', 'view'], ['reports', 'view']]);
  const rana = { type: 'staff' as const, staffId: ranaId };
  const karim = { type: 'staff' as const, staffId: karimId };

  const settings: Record<string, unknown> = {
    store: { name: 'Adlouni', contactEmail: 'hello@adlouni.test', whatsappNumber: '+96170000000', currency: 'USD', timeZone: 'Asia/Beirut', defaultCountryCode: '961' },
    topBarText: 'Free delivery on orders over $100 · Cash on delivery across Lebanon',
    lowStockThreshold: 3,
    refusalLimit: 2,
    freeDeliveryThresholdCents: 10000,
    ownerNotifyEmail: ownerEmail,
  };
  await db.insertInto('settings').values(Object.entries(settings).map(([key, v]) => ({ key, value_json: JSON.stringify(v), updated_by_staff_id: ownerId }))).execute();
  await logActivity(db, ownerActor, 'settings', null, 'update', undefined, settings);
  await db.insertInto('job_locks').values(['expire_codes', 'cleanup', 'low_stock_summary', 'report_rollup', 'analyze_tables'].map((name) => ({ name, locked_until: new RealDate(0), locked_by: '-' }))).ignore().execute();

  await db.insertInto('pages').values(PAGES.map(([slug, title, body]) => ({ slug, title, body_markdown: body }))).execute();

  // size sets
  const SETS: Record<string, string[]> = {
    Clothing: ['S', 'M', 'L', 'XL', 'XXL', 'XXXL'],
    Women: ['XS', 'S', 'M', 'L', 'XL'],
    Waist: ['28', '30', '32', '34', '36', '38'],
    'One size': ['One size'],
  };
  const setIds: Record<string, number> = {};
  const sizeIds: Record<string, Record<string, number>> = {};
  for (const [name, labels] of Object.entries(SETS)) {
    const r = await db.insertInto('size_sets').values({ name }).executeTakeFirstOrThrow();
    setIds[name] = Number(r.insertId);
    await db.insertInto('sizes').values(labels.map((label, i) => ({ size_set_id: setIds[name]!, label, sort_order: i + 1 }))).execute();
    const rows = await db.selectFrom('sizes').select(['id', 'label']).where('size_set_id', '=', setIds[name]!).execute();
    sizeIds[name] = Object.fromEntries(rows.map((r) => [r.label, r.id]));
  }
  const chartIds: Record<string, number> = {};
  for (const [name, table, notes] of CHARTS) {
    const r = await db.insertInto('size_charts').values({ name, table_json: JSON.stringify(table), notes }).executeTakeFirstOrThrow();
    chartIds[name] = Number(r.insertId);
  }

  const areaIds: Record<string, number> = {};
  for (const [i, a] of P.AREAS.entries()) {
    const r = await db.insertInto('delivery_areas').values({ name: a.name, fee_cents: dollars(a.fee), is_active: a.active === false ? 0 : 1, sort_order: i + 1 }).executeTakeFirstOrThrow();
    areaIds[a.name] = Number(r.insertId);
  }

  // loyalty rules
  const rules: Array<{ name: string; kind: 'next_order' | 'milestone'; order_number: number | null; reward_kind: 'percent' | 'fixed' | 'free_delivery'; reward_value: number; min_order_cents: number | null; valid_days: number; is_active: number }> = [
    { name: 'Thank-you: 10% off the next order', kind: 'next_order', order_number: null, reward_kind: 'percent', reward_value: 10, min_order_cents: null, valid_days: 30, is_active: 1 },
    { name: '3rd order: free delivery', kind: 'milestone', order_number: 3, reward_kind: 'free_delivery', reward_value: 0, min_order_cents: null, valid_days: 45, is_active: 1 },
    { name: '5th order: $15 off', kind: 'milestone', order_number: 5, reward_kind: 'fixed', reward_value: 1500, min_order_cents: 6000, valid_days: 60, is_active: 1 },
    { name: '10th order: 20% off (paused)', kind: 'milestone', order_number: 10, reward_kind: 'percent', reward_value: 20, min_order_cents: null, valid_days: 60, is_active: 0 },
  ];
  for (const r of rules) {
    const x = await db.insertInto('loyalty_rules').values(r).executeTakeFirstOrThrow();
    await logActivity(db, ownerActor, 'loyalty_rule', Number(x.insertId), 'create', undefined, r);
  }

  /* ------------------------------ categories ------------------------------ */
  console.log('categories and products…');
  await at(T0 + 5 * D);
  const catIds: Record<string, number> = {};
  for (const [i, c] of CATEGORIES.entries()) {
    const img = await processImage(await photo(c.cover, 'tall'), 'categories');
    const r = await db.insertInto('categories').values({ name: c.name, slug: c.slug, image_key: img.baseKey, sort_order: i + 1, is_visible: 1 }).executeTakeFirstOrThrow();
    catIds[c.slug] = Number(r.insertId);
    await logActivity(db, karim, 'category', catIds[c.slug]!, 'create', undefined, { name: c.name });
  }

  /* ------------------------------- products ------------------------------- */
  interface Live {
    id: number;
    title: string;
    cat: string;
    pop: number;
    sizeSet: string;
    publishedAt: number;
    priceCents: number;
    colours: Array<{ id: number; name: string; first: boolean }>;
    sizes: Array<{ id: number; label: string }>;
  }
  const live: Live[] = [];
  const productIdByTitle: Record<string, number> = {};
  for (const p of PRODUCTS) {
    const publishedAt = p.status === 'draft' ? null : NOW - p.publishedDaysAgo * D - int(2, 20) * H;
    const createdAt = p.status === 'draft' ? NOW - int(1, 2) * D - int(1, 8) * H : publishedAt! - int(1, 4) * D;
    await at(createdAt);
    const labels = p.sizes ?? SETS[p.sizeSet]!;
    const r = await db
      .insertInto('products')
      .values({
        category_id: catIds[p.cat]!,
        size_set_id: setIds[p.sizeSet]!,
        size_chart_id: p.chart ? chartIds[p.chart]! : null,
        size_guide_on: p.chart ? 1 : 0,
        title: p.title,
        slug: slug(p.title),
        description: p.description,
        fabric_care: p.fabricCare,
        price_cents: dollars(p.price),
        cost_cents: dollars(p.cost),
        status: p.status === 'draft' ? 'draft' : 'published',
        is_featured: p.featured ? 1 : 0,
        published_at: publishedAt ? new Date(publishedAt) : null,
      })
      .executeTakeFirstOrThrow();
    const pid = Number(r.insertId);
    productIdByTitle[p.title] = pid;
    await db.insertInto('product_sizes').values(labels.map((l) => ({ product_id: pid, size_id: sizeIds[p.sizeSet]![l]! }))).execute();
    const colours: Live['colours'] = [];
    let order = 0;
    for (const [k, c] of p.colours.entries()) {
      const cr = await db.insertInto('colours').values({ product_id: pid, name: c.name, hex: c.hex, sort_order: k + 1 }).executeTakeFirstOrThrow();
      const cid = Number(cr.insertId);
      colours.push({ id: cid, name: c.name, first: k === 0 });
      for (const ph of c.photos) {
        const img = await processImage(await photo(ph, 'portrait'), `products/${pid}`);
        order++;
        await db.insertInto('photos').values({ product_id: pid, colour_id: cid, storage_key: img.baseKey, width: img.width, height: img.height, sort_order: order, is_cover: order === 1 ? 1 : 0 }).execute();
      }
    }
    await sql`INSERT INTO stock (product_id, colour_id, size_id, on_hand, reserved)
      SELECT c.product_id, c.id, ps.size_id, 60, 0 FROM colours c JOIN product_sizes ps ON ps.product_id = c.product_id WHERE c.product_id = ${pid}`.execute(db);
    await sql`UPDATE products p JOIN categories c ON c.id = p.category_id
      SET p.search_text = LEFT(CONCAT_WS(' ', c.name, (SELECT GROUP_CONCAT(co.name SEPARATOR ' ') FROM colours co WHERE co.product_id = p.id)), 500)
      WHERE p.id = ${pid}`.execute(db);
    await logActivity(db, karim, 'product', pid, 'create', undefined, { title: p.title, priceCents: dollars(p.price), status: 'draft' });
    if (publishedAt) {
      await at(publishedAt);
      await logActivity(db, karim, 'product', pid, 'update', { status: 'draft' }, { status: 'published' });
      const sizes = labels.map((l) => ({ id: sizeIds[p.sizeSet]![l]!, label: l }));
      live.push({ id: pid, title: p.title, cat: p.cat, pop: p.pop, sizeSet: p.sizeSet, publishedAt, priceCents: dollars(p.price), colours, sizes });
    }
    process.stdout.write('.');
  }
  console.log(` ${PRODUCTS.length} products`);
  const hiddenTitle = PRODUCTS.find((p) => p.status === 'hidden')?.title;

  /* ----------------------------- promotions ------------------------------ */
  const promoIds: Record<string, number> = {};
  const beirutMidnight = (dayOffset: number) => {
    const day = addDays(localDay(new RealDate(NOW), 'Asia/Beirut'), dayOffset);
    return RealDate.parse(`${day}T00:00:00+02:00`);
  };
  const PROMOS: Array<{ key: string; name: string; kind: 'percent' | 'fixed' | 'order_amount'; value: number; min?: number; target: 'products' | 'categories' | 'store'; cats?: string[]; products?: string[]; start: number; end: number | null; paused?: boolean; by: typeof karim }> = [
    { key: 'summer', name: 'End of summer: 30% off dresses', kind: 'percent', value: 30, target: 'categories', cats: ['dresses'], start: beirutMidnight(-96), end: beirutMidnight(-76), by: karim },
    { key: 'school', name: 'Back to school: $5 off every tee', kind: 'fixed', value: 500, target: 'categories', cats: ['t-shirts'], start: beirutMidnight(-86), end: beirutMidnight(-71), by: karim },
    { key: 'linen', name: 'Flash sale: linen shirts 25% off', kind: 'percent', value: 25, target: 'products', products: ['Relaxed Linen Shirt'], start: beirutMidnight(-64), end: beirutMidnight(-62), by: karim },
    { key: 'knit', name: 'Autumn knit week: 15% off knitwear', kind: 'percent', value: 15, target: 'categories', cats: ['knitwear'], start: beirutMidnight(-55), end: beirutMidnight(-48), by: karim },
    { key: 'spend', name: 'Spend $150, save $20', kind: 'order_amount', value: 2000, min: 15000, target: 'store', start: beirutMidnight(-26), end: null, by: ownerActor as typeof karim },
    { key: 'outer', name: 'Winter outerwear: 20% off', kind: 'percent', value: 20, target: 'categories', cats: ['jackets'], start: beirutMidnight(-11), end: beirutMidnight(15), by: karim },
    { key: 'biker', name: 'Leather biker: $40 off', kind: 'fixed', value: 4000, target: 'products', products: ['Leather Biker Jacket'], start: beirutMidnight(-6), end: beirutMidnight(36), by: karim },
    { key: 'hoodie', name: 'Hoodie week: 20% off', kind: 'percent', value: 20, target: 'categories', cats: ['hoodies'], start: beirutMidnight(-3), end: beirutMidnight(5), paused: true, by: karim },
    { key: 'bf', name: 'Black Friday: 25% off everything', kind: 'percent', value: 25, target: 'store', start: beirutMidnight(1), end: beirutMidnight(5), by: ownerActor as typeof karim },
    { key: 'gift', name: 'Holiday gift edit: 15% off accessories', kind: 'percent', value: 15, target: 'categories', cats: ['accessories'], start: beirutMidnight(19), end: beirutMidnight(31), by: karim },
  ];
  // created in time order a few days before they start (or "today" for the scheduled ones)
  const promoEvents = PROMOS.map((p) => ({ t: Math.min(p.start - int(2, 6) * D - int(1, 9) * H, NOW - int(2, 30) * H), p }));

  /* ------------------------------- codes --------------------------------- */
  const CODES: Array<{ code: string; kind: 'percent' | 'fixed' | 'free_delivery'; value: number; min?: number; cats?: string[]; start?: number; expires?: number; maxUses?: number; perPhone?: number; created: number; disableAt?: number }> = [
    { code: 'WELCOME10', kind: 'percent', value: 10, perPhone: 1, created: NOW - 150 * D },
    { code: 'SUMMER25', kind: 'percent', value: 25, perPhone: 1, start: NOW - 120 * D, expires: NOW - 80 * D, created: NOW - 121 * D },
    { code: 'FRIENDS5', kind: 'fixed', value: 500, min: 4000, created: NOW - 100 * D, disableAt: NOW - 33 * D },
    { code: 'FREESHIP60', kind: 'free_delivery', value: 0, min: 6000, expires: NOW + 35 * D, created: NOW - 60 * D },
    { code: 'INSTA20', kind: 'percent', value: 20, maxUses: 40, perPhone: 1, start: NOW - 45 * D, expires: NOW - 15 * D, created: NOW - 46 * D },
    { code: 'LEA15', kind: 'percent', value: 15, maxUses: 100, perPhone: 1, created: NOW - 30 * D },
    { code: 'WINTER15', kind: 'percent', value: 15, cats: ['jackets', 'knitwear'], start: NOW - 20 * D, expires: NOW + 65 * D, created: NOW - 21 * D },
    { code: 'BLACKFRIDAY', kind: 'free_delivery', value: 0, start: beirutMidnight(1), expires: beirutMidnight(5), created: NOW - 2 * D },
  ];
  const codeEvents = CODES.map((c) => ({ t: c.created, c }));

  /* ------------------------------ customers ------------------------------ */
  interface Cust {
    name: string;
    phone: string;
    area: string;
    address: string;
    note: string | null;
    loyalty: number; // how likely to come back
    refuser: boolean;
    orders: number;
  }
  const usedPhones = new Set<string>();
  const newCustomer = (): Cust => {
    const female = chance(0.62);
    const name = `${pick(female ? P.FIRST_F : P.FIRST_M)} ${pick(P.LAST)}`;
    let phone = '';
    do {
      const pre = pick(['3', '70', '71', '76', '78', '79', '81']);
      phone = `+961${pre}${String(int(0, 999999)).padStart(6, '0')}`;
    } while (usedPhones.has(phone));
    usedPhones.add(phone);
    const area = weighted(P.AREAS.filter((a) => a.active !== false), (a) => ({ Beirut: 30, Metn: 16, Baabda: 10, Keserwan: 10 })[a.name] ?? 4);
    const address = `${pick(area.places)}, ${pick(P.BUILDINGS)}, ${pick(['Ground', '1st', '2nd', '3rd', '4th', '5th', '7th'])} floor`;
    return { name, phone, area: area.name, address, note: chance(0.25) ? pick(P.NOTES) : null, loyalty: Math.pow(rand(), 2.2), refuser: chance(0.02), orders: 0 };
  };
  const customers: Cust[] = [];

  /* ------------------------------ timeline ------------------------------- */
  type Ev = { t: number; run: () => Promise<void> };
  const queue: Ev[] = [];
  const push = (t: number, run: () => Promise<void>) => {
    if (t >= NOW - 60_000) return; // the future has not happened yet
    let lo = 0;
    let hi = queue.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (queue[mid]!.t <= t) lo = mid + 1;
      else hi = mid;
    }
    queue.splice(lo, 0, { t, run });
  };

  for (const { t, p } of promoEvents) {
    push(t, async () => {
      const r = await db
        .insertInto('promotions')
        .values({ name: p.name, kind: p.kind, value: p.value, min_order_cents: p.min ?? null, target: p.target, starts_at: new Date(p.start), ends_at: p.end ? new Date(p.end) : null, is_paused: 0, created_by_staff_id: p.by.staffId })
        .executeTakeFirstOrThrow();
      const id = Number(r.insertId);
      promoIds[p.key] = id;
      if (p.cats) await db.insertInto('promotion_categories').values(p.cats.map((c) => ({ promotion_id: id, category_id: catIds[c]! }))).execute();
      if (p.products) await db.insertInto('promotion_products').values(p.products.map((t2) => ({ promotion_id: id, product_id: productIdByTitle[t2]! }))).execute();
      await logActivity(db, p.by, 'promotion', id, 'create', undefined, { name: p.name, kind: p.kind, value: p.value, startsAt: new Date(p.start), endsAt: p.end ? new Date(p.end) : null });
      if (p.paused) {
        push(Math.max(p.start + int(10, 30) * H, NOW - 20 * H), async () => {
          await db.updateTable('promotions').set({ is_paused: 1 }).where('id', '=', id).execute();
          await logActivity(db, ownerActor, 'promotion', id, 'pause', { is_paused: false }, { is_paused: true });
        });
      }
    });
  }
  const codeIds: Record<string, number> = {};
  for (const { t, c } of codeEvents) {
    push(t, async () => {
      const r = await db
        .insertInto('promo_codes')
        .values({
          code: c.code,
          kind: c.kind,
          value: c.value,
          min_order_cents: c.min ?? null,
          applies_to: c.cats ? 'categories' : 'order',
          starts_at: c.start ? new Date(c.start) : null,
          expires_at: c.expires ? new Date(c.expires) : null,
          max_uses: c.maxUses ?? null,
          max_uses_per_phone: c.perPhone ?? null,
          source: 'manual',
          created_by_staff_id: c.code === 'LEA15' ? ownerId : ranaId,
        })
        .executeTakeFirstOrThrow();
      const id = Number(r.insertId);
      codeIds[c.code] = id;
      if (c.cats) await db.insertInto('promo_code_categories').values(c.cats.map((k) => ({ code_id: id, category_id: catIds[k]! }))).execute();
      await logActivity(db, c.code === 'LEA15' ? ownerActor : rana, 'promo_code', id, 'create', undefined, { code: c.code, kind: c.kind, value: c.value });
      if (c.disableAt) {
        push(c.disableAt, async () => {
          await db.updateTable('promo_codes').set({ status: 'disabled' }).where('id', '=', id).execute();
          await logActivity(db, rana, 'promo_code', id, 'disable', { status: 'active' }, { status: 'disabled' });
        });
      }
    });
  }

  // daily demand: slow start, growing, busier on weekends, sales and the run-up to Black Friday
  const START = NOW - 125 * D;
  for (let day = 0; day <= 125; day++) {
    const dayStart = START + day * D;
    const progress = day / 125;
    const dow = new RealDate(dayStart).getUTCDay();
    let rate = 2.2 + 7 * Math.pow(progress, 1.3);
    if (dow === 6 || dow === 0) rate *= 1.35;
    if (dayStart > NOW - 96 * D && dayStart < NOW - 76 * D) rate *= 1.25; // summer sale
    if (dayStart > NOW - 11 * D) rate *= 1.2; // outerwear sale
    const n = Math.max(0, Math.round(rate + (rand() - 0.5) * rate * 0.7));
    for (let i = 0; i < n; i++) {
      const hour = weighted([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21], (h) => (h >= 16 && h <= 20 ? 3 : h >= 11 ? 2 : 1)); // Beirut time
      const t = Date.UTC(new RealDate(dayStart).getUTCFullYear(), new RealDate(dayStart).getUTCMonth(), new RealDate(dayStart).getUTCDate(), hour - 2, int(0, 59), int(0, 59));
      push(t, () => newOrder(t));
    }
  }
  // a busy last day so the dashboard has fresh work waiting
  for (let i = 0; i < 7; i++) {
    const t = NOW - between(0.3, 22) * H;
    push(t, () => newOrder(t));
  }

  // campaigns
  const campaign = (t: number, name: string, filter: { minDeliveredOrders: number; minSpentCents: number; inactiveDays?: number }, reward: { kind: 'percent' | 'fixed' | 'free_delivery'; value: number; min: number | null; days: number }) =>
    push(t, async () => {
      const r = await db
        .insertInto('campaigns')
        .values({ name, filter_json: JSON.stringify(filter), reward_kind: reward.kind, reward_value: reward.value, min_order_cents: reward.min, valid_days: reward.days, created_by_staff_id: ownerId })
        .executeTakeFirstOrThrow();
      const id = Number(r.insertId);
      let q = db.selectFrom('customers').select(['id', 'phone']).where('is_blocked', '=', 0).where('delivered_count', '>=', filter.minDeliveredOrders).where('total_spent_cents', '>=', filter.minSpentCents);
      if (filter.inactiveDays) q = q.where('last_order_at', '<', new Date(t - filter.inactiveDays * D));
      const list = await q.execute();
      let issued = 0;
      await db.transaction().execute(async (trx) => {
        for (const cu of list) {
          const c = await insertPersonalCode(trx, { prefix: 'GIFT', kind: reward.kind, value: reward.value, minOrderCents: reward.min, validDays: reward.days, phone: cu.phone, customerId: cu.id, source: 'campaign', campaignId: id, createdBy: ownerId });
          if (c) {
            issued++;
            if (chance(0.85)) await trx.updateTable('promo_codes').set({ sent_at: new Date(t + int(5, 90) * 60_000) }).where('id', '=', c.id).execute();
          }
        }
      });
      await db.updateTable('campaigns').set({ issued_count: issued }).where('id', '=', id).execute();
      await logActivity(db, ownerActor, 'campaign', id, 'create', undefined, { name, filter, issued });
    });
  campaign(NOW - 41 * D, 'Win-back: quiet for 30 days', { minDeliveredOrders: 1, minSpentCents: 0, inactiveDays: 30 }, { kind: 'percent', value: 15, min: null, days: 21 });
  campaign(NOW - 12 * D, 'VIP thank-you (spent $200+)', { minDeliveredOrders: 2, minSpentCents: 20000 }, { kind: 'fixed', value: 1000, min: 5000, days: 30 });

  /* ------------------------------ an order ------------------------------- */
  const sizeWeights: Record<string, number> = { XS: 8, S: 22, M: 32, L: 28, XL: 15, XXL: 7, XXXL: 2, '28': 6, '30': 18, '32': 28, '34': 24, '36': 14, '38': 6, 'One size': 1 };
  let placed = 0;
  let skipped = 0;
  const blockedPhones = new Set<string>();

  async function newOrder(t: number) {
    let cu: Cust;
    const returning = customers.filter((c) => !blockedPhones.has(c.phone) && c.orders > 0);
    if (returning.length > 8 && chance(0.42)) cu = weighted(returning, (c) => 0.05 + c.loyalty * 3);
    else {
      cu = newCustomer();
      customers.push(cu);
    }
    const available = live.filter((p) => p.publishedAt < t && !(p.title === hiddenTitle && t > NOW - 9 * D));
    const lines = new Map<string, { productId: number; colourId: number; sizeId: number; qty: number; cat: string; price: number }>();
    const nLines = weighted([1, 2, 3, 4], (n) => [0, 55, 30, 11, 4][n]!);
    for (let i = 0; i < nLines; i++) {
      const p = weighted(available, (x) => x.pop * (t - x.publishedAt < 14 * D ? 1.6 : 1));
      const colour = weighted(p.colours, (c) => (c.first ? 2.2 : 1));
      const size = weighted(p.sizes, (s) => sizeWeights[s.label] ?? 1);
      const k = `${p.id}:${colour.id}:${size.id}`;
      const prev = lines.get(k);
      if (prev) prev.qty++;
      else lines.set(k, { productId: p.id, colourId: colour.id, sizeId: size.id, qty: chance(0.08) ? 2 : 1, cat: p.cat, price: p.priceCents });
    }
    const items = [...lines.values()];
    const sub = items.reduce((s, l) => s + l.price * l.qty, 0);

    // codes: a personal reward first, otherwise a public code now and then
    let code: string | undefined;
    const personal = await db
      .selectFrom('promo_codes')
      .select(['code', 'min_order_cents'])
      .where('phone', '=', cu.phone)
      .where('status', '=', 'active')
      .where('used_count', '=', 0)
      .where('expires_at', '>', new Date(t))
      .orderBy('expires_at')
      .execute();
    const usable = personal.filter((c) => (c.min_order_cents ?? 0) <= sub);
    if (usable.length && chance(0.55)) code = usable[0]!.code;
    else {
      const pub = CODES.filter((c) => codeIds[c.code] && !c.disableAt && (!c.start || c.start <= t) && (!c.expires || c.expires > t) && (c.min ?? 0) <= sub);
      const r = rand();
      if (cu.orders === 0 && r < 0.22 && pub.some((c) => c.code === 'WELCOME10')) code = 'WELCOME10';
      else if (r > 0.88 && pub.length) code = weighted(pub, (c) => ({ INSTA20: 4, LEA15: 3, WINTER15: 3, SUMMER25: 3, FREESHIP60: 2, FRIENDS5: 1 })[c.code] ?? 1).code;
    }

    _resetPhoneLimiter();
    const body = { name: cu.name, phone: cu.phone.replace('+961', '0'), areaId: areaIds[cu.area]!, address: cu.address, note: cu.note && chance(0.6) ? cu.note : undefined, items: items.map(({ productId, colourId, sizeId, qty }) => ({ productId, colourId, sizeId, qty })), code };
    let res;
    try {
      res = await placeOrder(body, randomUUID(), null);
    } catch (e) {
      const err = e as { code?: string };
      if (body.code && (err.code === 'code_rejected' || err.code === 'code_not_found')) {
        try {
          res = await placeOrder({ ...body, code: undefined }, randomUUID(), null);
        } catch {
          skipped++;
          return;
        }
      } else {
        skipped++;
        return;
      }
    }
    cu.orders++;
    placed++;
    if (placed % 50 === 0) process.stdout.write(`${placed} `);
    const o = await db.selectFrom('orders').select(['id', 'customer_id']).where('number', '=', res.order.number).executeTakeFirstOrThrow();
    scheduleFate(o.id, cu, t, items.length);
  }

  function staffFor() {
    return chance(0.7) ? rana : ownerActor;
  }

  function scheduleFate(orderId: number, cu: Cust, t: number, lineCount: number) {
    if (t > NOW - 9 * H && chance(0.85)) return; // today's orders are still waiting for the team
    const r = rand();
    const tConfirm = t + between(0.2, 7) * H;
    const tShip = tConfirm + between(10, 40) * H;
    const tDeliver = tShip + between(5, 30) * H;
    const serialRefuser = cu.refuser;
    if (r < 0.065 && !serialRefuser) {
      const fromNew = chance(0.6);
      push(fromNew ? t + between(1, 18) * H : tConfirm + between(2, 20) * H, async () => {
        if (!fromNew) await changeStatus(orderId, 'confirmed', staffFor());
        await changeStatus(orderId, 'cancelled', staffFor(), { reason: pick(P.CANCEL_REASONS) });
      });
      return;
    }
    push(tConfirm, () => changeStatus(orderId, 'confirmed', staffFor()).then(() => undefined));
    push(tShip, () => changeStatus(orderId, 'shipped', staffFor(), { courierName: pick(P.COURIERS) }).then(() => undefined));
    if (serialRefuser || r < 0.105) {
      push(tDeliver, async () => {
        const res = await changeStatus(orderId, 'refused', rana, { reason: pick(P.REFUSE_REASONS) });
        if (res.suggestBlock && !blockedPhones.has(cu.phone)) {
          blockedPhones.add(cu.phone);
          const c = await db.selectFrom('customers').select('id').where('phone', '=', cu.phone).executeTakeFirstOrThrow();
          await db.updateTable('customers').set({ is_blocked: 1, block_reason: 'Refused two cash-on-delivery orders', blocked_at: new Date() }).where('id', '=', c.id).execute();
          await logActivity(db, rana, 'customer', c.id, 'block', { is_blocked: false }, { is_blocked: true, reason: 'Refused two cash-on-delivery orders' });
        }
      });
      return;
    }
    push(tDeliver, async () => {
      const res = await changeStatus(orderId, 'delivered', staffFor());
      for (const c of res.issuedCodes) if (chance(0.8)) await db.updateTable('promo_codes').set({ sent_at: new Date(Date.now() + int(10, 240) * 60_000) }).where('id', '=', c.id).execute();
    });
    const after = tDeliver + between(2, 9) * D;
    if (r > 0.97) {
      push(after, async () => {
        const items = await db.selectFrom('order_items').select(['id', 'qty']).where('order_id', '=', orderId).execute();
        await recordReturn(orderId, { kind: 'return', reason: pick(P.RETURN_REASONS), items: items.map((i) => ({ orderItemId: i.id, qty: i.qty, restock: chance(0.85) })) }, rana);
      });
    } else if (r > 0.95) {
      push(after, async () => {
        const it = await db.selectFrom('order_items').select(['id', 'product_id', 'colour_id', 'size_id']).where('order_id', '=', orderId).executeTakeFirstOrThrow();
        const p = live.find((x) => x.id === it.product_id);
        const other = p?.sizes.find((s) => s.id !== it.size_id && Math.abs(p.sizes.indexOf(s) - p.sizes.findIndex((z) => z.id === it.size_id)) === 1);
        if (!p || !other || !it.colour_id) return;
        const ex = await recordReturn(orderId, { kind: 'exchange', reason: pick(['Too small', 'Too big']), items: [{ orderItemId: it.id, qty: 1, restock: true }], replacement: [{ productId: p.id, colourId: it.colour_id, sizeId: other.id, qty: 1 }] }, rana);
        if (ex.replacementOrderId) {
          const rid = ex.replacementOrderId;
          const ts = Date.now() + between(12, 30) * H;
          push(ts, () => changeStatus(rid, 'shipped', rana, { courierName: pick(P.COURIERS) }).then(() => undefined));
          push(ts + between(5, 24) * H, () => changeStatus(rid, 'delivered', rana).then(() => undefined));
        }
      });
    } else if (r > 0.935 && lineCount > 1) {
      push(after, async () => {
        const it = await db.selectFrom('order_items').select(['id']).where('order_id', '=', orderId).orderBy('id', 'desc').executeTakeFirstOrThrow();
        await recordReturn(orderId, { kind: 'return', reason: pick(P.RETURN_REASONS), items: [{ orderItemId: it.id, qty: 1, restock: true }] }, rana);
      });
    }
  }

  // a product that was hidden after a while, and an edit of a price
  if (hiddenTitle) {
    push(NOW - 9 * D, async () => {
      await db.updateTable('products').set({ status: 'hidden' }).where('id', '=', productIdByTitle[hiddenTitle]!).execute();
      await logActivity(db, karim, 'product', productIdByTitle[hiddenTitle]!, 'update', { status: 'published' }, { status: 'hidden' });
    });
  }

  /* -------------------------------- run ---------------------------------- */
  console.log(`replaying ${queue.length} scheduled events…`);
  let failed = 0;
  while (queue.length) {
    const ev = queue.shift()!;
    await at(ev.t);
    try {
      await ev.run();
    } catch (e) {
      failed++;
      if (failed < 10) console.warn('\nevent failed:', (e as Error).message);
    }
  }
  console.log(`\nplaced ${placed} orders (${skipped} skipped, ${failed} events failed)`);

  /* ------------------------------ finishing ------------------------------ */
  simNow = null;
  await sql`SET TIMESTAMP = DEFAULT`.execute(db);

  // realistic stock today: most sizes in stock, some low, a few sold out; held units stay held
  // (hash of the id, not RAND(id): MySQL's seeded RAND gives near-identical values for small seeds)
  await sql`UPDATE stock SET on_hand = reserved + CASE
      WHEN MOD(CRC32(CONCAT('s', id)), 100) < 5 AND reserved = 0 THEN 0
      WHEN MOD(CRC32(CONCAT('l', id)), 100) < 14 THEN 1 + MOD(CRC32(CONCAT('q', id)), 3)
      ELSE 4 + MOD(CRC32(CONCAT('r', id)), 22) END`.execute(db);
  await logActivity(db, karim, 'stock', null, 'count', undefined, { note: 'Monthly stock count' });

  await db.updateTable('staff').set({ last_login_at: new Date(NOW - 40 * 60_000) }).where('id', '=', ownerId).execute();
  await db.updateTable('staff').set({ last_login_at: new Date(NOW - 2 * H) }).where('id', '=', ranaId).execute();
  await db.updateTable('staff').set({ last_login_at: new Date(NOW - 26 * H) }).where('id', '=', karimId).execute();

  // home slides
  const wide = async (id: string) => (await processImage(await photo(id, 'wide'), 'slides')).baseKey;
  await db
    .insertInto('home_slides')
    .values([
      { image_key: await wide(SLIDE_PHOTOS.winter), title: 'The winter edit', text: 'Wool coats, puffers and leather, now 20% off for a limited time.', button_text: 'Shop outerwear', link_url: '/c/jackets', promotion_id: promoIds.outer ?? null, sort_order: 1, is_active: 1 },
      { image_key: await wide(SLIDE_PHOTOS.knit), title: 'Knits for cold evenings', text: 'Cable knits, cardigans and chunky sweaters, new this month.', button_text: 'Shop knitwear', link_url: '/c/knitwear', sort_order: 2, is_active: 1 },
      { image_key: await wide(SLIDE_PHOTOS.sale), title: 'Black Friday: 25% off everything', text: 'Four days only. Free delivery with code BLACKFRIDAY.', button_text: 'Shop the sale', link_url: '/sale', promotion_id: promoIds.bf ?? null, starts_at: new Date(beirutMidnight(1)), ends_at: new Date(beirutMidnight(5)), sort_order: 3, is_active: 1 },
    ])
    .execute();
  await logActivity(db, karim, 'home_slide', null, 'update', undefined, { slides: 3 });

  const expired = await jobs.expireCodes();
  const tz = 'Asia/Beirut';
  const today = localDay(new RealDate(NOW), tz);
  const days = await rollUp(addDays(today, -130), today);
  cache.clear();

  const counts = await sql<{ t: string; n: number }>`
    SELECT 'products' t, COUNT(*) n FROM products UNION ALL SELECT 'photos', COUNT(*) FROM photos
    UNION ALL SELECT 'customers', COUNT(*) FROM customers UNION ALL SELECT 'orders', COUNT(*) FROM orders
    UNION ALL SELECT 'promotions', COUNT(*) FROM promotions UNION ALL SELECT 'codes', COUNT(*) FROM promo_codes
    UNION ALL SELECT 'redemptions', COUNT(*) FROM code_redemptions UNION ALL SELECT 'returns', COUNT(*) FROM returns
    UNION ALL SELECT 'activity', COUNT(*) FROM activity_log`.execute(db);
  console.log(counts.rows.map((r) => `${r.t}: ${r.n}`).join(' · '));
  console.log(`expired ${expired} codes, rolled up ${days} days. Restart the API so its cache is fresh.`);
  await closeDb();
  void dbRo;
  process.exit(0);
}

function slug(s: string) {
  return s
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const PAGES: Array<[string, string, string]> = [
  ['delivery', 'Delivery', `We deliver to every area listed at checkout, usually within **1–3 working days**.\n\n- Beirut: $3\n- Metn and Baabda: $4\n- Keserwan and Aley: $5\n- Byblos, Batroun and Saida: $6\n- Tripoli and Zahle: $7\n- Tyre: $8\n\n**Free delivery on orders over $100.** You pay in cash when your order arrives, so please have the exact amount ready. We will message you on WhatsApp to confirm your order before it ships.`],
  ['returns', 'Returns and exchanges', `Not the right fit? You can exchange or return any item within **7 days** of delivery.\n\n1. Message us on WhatsApp with your order number.\n2. Keep the item unworn, unwashed and with its tags.\n3. Our courier collects it and brings the new size, or we refund you in cash.\n\nExchanges for a different size are free. Sale items can be exchanged but not refunded. Underwear and earrings cannot be returned for hygiene reasons.`],
  ['size-guide', 'Size guide', `Every product shows its own size chart, measured flat on the garment. If you are between two sizes, take the larger one for a relaxed fit or the smaller one for a closer fit.\n\nStill unsure? Send us your height and usual size on WhatsApp and we will help you choose.`],
  ['faqs', 'FAQs', `**Do I need an account?** No. Just add to your bag and check out with your name, phone number and address.\n\n**How do I pay?** In cash when the order arrives.\n\n**Can I try before I pay?** Yes, the courier can wait a few minutes while you try your items.\n\n**Do you have a shop?** We are online only for now; follow us on Instagram for pop-up dates.\n\n**How do loyalty rewards work?** After each delivered order we send you a personal code for your next order. Your 3rd order earns free delivery and your 5th $15 off.`],
  ['contact', 'Contact', `Message us on WhatsApp at **+961 70 000 000**, every day from 10 am to 8 pm.\n\nEmail: hello@adlouni.test\n\nInstagram: @adlouni.store`],
  ['privacy', 'Privacy', `We keep your name, phone number and delivery address only to deliver your orders, handle returns and send you rewards you have earned. We never sell or share your details. Ask us on WhatsApp at any time to see or delete the information we hold about you.`],
  ['terms', 'Terms', `Prices are in US dollars and include VAT. Promotions cannot be combined unless stated; the best single offer is applied automatically. We may cancel an order if an item is no longer available, and we will tell you straight away. Orders that are refused at the door may limit future cash-on-delivery orders from the same number.`],
];

const CHARTS: Array<[string, unknown, string]> = [
  [
    'Tops',
    {
      columns: ['Chest (cm)', 'Length (cm)', 'Sleeve (cm)'],
      rows: [
        { size: 'XS', values: ['48', '64', '58'] },
        { size: 'S', values: ['52', '68', '60'] },
        { size: 'M', values: ['55', '71', '62'] },
        { size: 'L', values: ['58', '74', '63'] },
        { size: 'XL', values: ['61', '76', '64'] },
        { size: 'XXL', values: ['64', '78', '65'] },
        { size: 'XXXL', values: ['67', '80', '66'] },
      ],
    },
    'Measured flat across the chest from armpit to armpit. Oversized styles are cut 4–6 cm wider.',
  ],
  [
    'Bottoms',
    {
      columns: ['Waist (cm)', 'Hip (cm)', 'Inseam (cm)'],
      rows: [
        { size: '28', values: ['72', '94', '78'] },
        { size: '30', values: ['77', '99', '79'] },
        { size: '32', values: ['82', '104', '80'] },
        { size: '34', values: ['87', '109', '81'] },
        { size: '36', values: ['92', '114', '81'] },
        { size: '38', values: ['97', '119', '82'] },
        { size: 'XS', values: ['62', '88', '76'] },
        { size: 'S', values: ['66', '92', '77'] },
        { size: 'M', values: ['70', '96', '78'] },
        { size: 'L', values: ['75', '101', '78'] },
      ],
    },
    'Waist measured on the body at the narrowest point. Hems can be shortened on request.',
  ],
  [
    'Dresses',
    {
      columns: ['Bust (cm)', 'Waist (cm)', 'Length (cm)'],
      rows: [
        { size: 'XS', values: ['80', '62', '118'] },
        { size: 'S', values: ['84', '66', '120'] },
        { size: 'M', values: ['88', '70', '122'] },
        { size: 'L', values: ['94', '76', '124'] },
        { size: 'XL', values: ['100', '82', '126'] },
      ],
    },
    'Length measured from the highest point of the shoulder.',
  ],
];

main().catch(async (e) => {
  console.error(e);
  process.exit(1);
});
