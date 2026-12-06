/**
 * DEV ONLY: gives the sample catalogue photos so the store can be judged visually.
 * Draws a garment silhouette per category on a tint of each colour, runs it through the
 * real upload pipeline (WebP 400/800/1600), and adds two home slides, category images,
 * featured picks and one running sale. Safe to run more than once.
 *   npx tsx --env-file=.env scripts/seed-demo-media.ts
 */
import sharp from 'sharp';
import { config } from '../src/config.ts';
import { closeDb, db } from '../src/db/index.ts';
import { cache } from '../src/lib/cache.ts';
import { processImage } from '../src/lib/images.ts';

if (config.NODE_ENV === 'production') throw new Error('demo media is for development only');

const SHAPES: Record<string, string> = {
  hoodies: 'M300 180 L380 150 Q450 210 520 150 L600 180 L720 300 L660 380 L610 340 L610 820 L290 820 L290 340 L240 380 L180 300 Z M390 160 Q450 260 510 160',
  't-shirts': 'M300 200 L390 165 Q450 215 510 165 L600 200 L710 300 L640 370 L600 330 L600 820 L300 820 L300 330 L260 370 L190 300 Z',
  jackets: 'M290 170 L390 140 L450 260 L510 140 L610 170 L720 320 L660 840 L590 840 L590 380 L450 860 L310 380 L310 840 L240 840 L180 320 Z',
  trousers: 'M320 160 L580 160 L610 860 L490 860 L450 360 L410 860 L290 860 Z',
  dresses: 'M380 150 L520 150 L540 300 L660 860 L240 860 L360 300 Z',
};

function shade(hex: string, f: number) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(Math.min(255, Math.max(0, v + (255 - v) * f))));
  return `rgb(${c.join(',')})`;
}

async function garment(cat: string, hex: string, variant: number): Promise<Buffer> {
  const bg = ['#efece6', '#e9e6df', '#f3f1ec'][variant % 3]!;
  const path = SHAPES[cat] ?? SHAPES['t-shirts']!;
  const tilt = variant === 1 ? 'rotate(-6 450 500) scale(0.92) translate(40 40)' : variant === 2 ? 'scale(1.35) translate(-115 -60)' : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1125" viewBox="0 0 900 1000" preserveAspectRatio="xMidYMid slice">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(hex, 0.12)}"/><stop offset="1" stop-color="${hex}"/></linearGradient>
    <radialGradient id="l" cx="0.3" cy="0.2" r="0.9"><stop offset="0" stop-color="#fff" stop-opacity="0.5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
    <rect width="900" height="1000" fill="${bg}"/><rect width="900" height="1000" fill="url(#l)"/>
    <ellipse cx="450" cy="905" rx="250" ry="24" fill="#000" opacity="0.08"/>
    <g transform="${tilt}"><path d="${path}" fill="url(#g)" stroke="${shade(hex, -0.2)}" stroke-width="3" stroke-linejoin="round"/></g></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function banner(title: string, a: string, b: string): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1030">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
    <rect width="2400" height="1030" fill="url(#g)"/>
    <g opacity="0.9" transform="translate(1350 60) scale(1.05)"><path d="${SHAPES.jackets}" fill="#1b1b1b"/></g>
    <g opacity="0.85" transform="translate(1850 160) scale(0.85)"><path d="${SHAPES.dresses}" fill="#c9b79c"/></g>
    <text x="80" y="990" font-family="sans-serif" font-size="28" fill="#fff" opacity="0.25">${title}</text></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function main() {
  const products = await db
    .selectFrom('products as p')
    .innerJoin('categories as c', 'c.id', 'p.category_id')
    .select(['p.id', 'c.slug as cat'])
    .where('p.status', '=', 'published')
    .where((eb) => eb.not(eb.exists(eb.selectFrom('photos as ph').select('ph.id').whereRef('ph.product_id', '=', 'p.id'))))
    .orderBy('p.published_at', 'desc')
    .orderBy('p.id', 'desc')
    .limit(Number(process.env.DEMO_PRODUCTS ?? 72))
    .execute();
  let n = 0;
  for (const p of products) {
    const colours = await db.selectFrom('colours').select(['id', 'hex']).where('product_id', '=', p.id).orderBy('sort_order').execute();
    let order = 0;
    for (const [ci, c] of colours.entries()) {
      for (let v = 0; v < (ci === 0 ? 3 : 1); v++) {
        const img = await processImage(await garment(p.cat, c.hex, v), `products/${p.id}`);
        await db
          .insertInto('photos')
          .values({ product_id: p.id, colour_id: c.id, storage_key: img.baseKey, width: img.width, height: img.height, sort_order: ++order, is_cover: order === 1 ? 1 : 0 })
          .execute();
      }
    }
    n++;
  }
  console.log(`photos added to ${n} products`);

  // featured: 8 of the newest with photos
  const feat = await db.selectFrom('products as p').select('p.id').where('p.status', '=', 'published').where((eb) => eb.exists(eb.selectFrom('photos as ph').select('ph.id').whereRef('ph.product_id', '=', 'p.id'))).orderBy('p.published_at', 'desc').limit(8).execute();
  if (feat.length) await db.updateTable('products').set({ is_featured: 1 }).where('id', 'in', feat.map((f) => f.id)).execute();

  // category images
  const cats = await db.selectFrom('categories').select(['id', 'slug', 'image_key']).execute();
  const tints: Record<string, string> = { hoodies: '#6b6f4e', 't-shirts': '#d8c9b0', jackets: '#2b2b2b', trousers: '#7a6a58', dresses: '#a4553f' };
  for (const c of cats) {
    if (c.image_key || !SHAPES[c.slug]) continue;
    const img = await processImage(await garment(c.slug, tints[c.slug] ?? '#888888', 0), 'categories');
    await db.updateTable('categories').set({ image_key: img.baseKey }).where('id', '=', c.id).execute();
  }

  // a running sale on jackets, and two slides (one counts down to it)
  const jackets = cats.find((c) => c.slug === 'jackets');
  let promoId: number | null = null;
  const existing = await db.selectFrom('promotions').select('id').where('name', '=', 'Demo: jackets 20%').executeTakeFirst();
  if (existing) promoId = existing.id;
  else if (jackets) {
    const r = await db
      .insertInto('promotions')
      .values({ name: 'Demo: jackets 20%', kind: 'percent', value: 20, target: 'categories', starts_at: new Date(Date.now() - 3600_000), ends_at: new Date(Date.now() + 5 * 86400_000) })
      .executeTakeFirstOrThrow();
    promoId = Number(r.insertId);
    await db.insertInto('promotion_categories').values({ promotion_id: promoId, category_id: jackets.id }).execute();
  }
  const slides = await db.selectFrom('home_slides').select('id').execute();
  if (!slides.length) {
    const a = await processImage(await banner('winter', '#d9d2c5', '#b9ae9b'), 'slides');
    const b = await processImage(await banner('sale', '#a4553f', '#6e2f20'), 'slides');
    await db
      .insertInto('home_slides')
      .values([
        { image_key: a.baseKey, title: 'The winter edit', text: 'Heavy knits, wool coats and relaxed fits for the cold months.', button_text: 'Shop jackets', link_url: '/c/jackets', sort_order: 1, is_active: 1 },
        { image_key: b.baseKey, title: '20% off jackets', text: 'Our best outerwear, for a few days only.', button_text: 'Shop the sale', link_url: '/sale', promotion_id: promoId, sort_order: 2, is_active: 1 },
      ])
      .execute();
  }
  cache.clear();
  console.log('demo media ready');
  await closeDb();
  process.exit(0); // the pools' idle timers would keep the process alive
}

main().catch(async (e) => {
  console.error(e);
  await closeDb();
  process.exit(1);
});
