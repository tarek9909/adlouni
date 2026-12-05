/**
 * Loads the real product catalogue from seed/catalog (products.json + images/) into the database.
 *
 *   npm run db:seed:catalog              adds the products as drafts
 *   npm run db:seed:catalog -- --publish adds them published
 *
 * Safe to run more than once: size sets, sizes and categories are added only when missing, and a
 * product whose slug already exists is skipped (so edits made in the dashboard are never overwritten).
 * Photos are processed like dashboard uploads and written to the configured storage (MEDIA_DIR or S3).
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sql } from 'kysely';
import { db, withTx } from './index.ts';
import { imageKeys, type StoredImage } from '../lib/images.ts';
import { processPhoto } from '../lib/image-queue.ts';
import { storage } from '../lib/storage.ts';
import { slugify } from '../lib/util.ts';

interface SeedColour { name: string; hex: string; stock: Record<string, number>; photos: string[] }
interface SeedProduct { sheetNo: number; slug: string; title: string; description: string; category: string; priceCents: number; sizeSet: string; sizes: string[]; colours: SeedColour[] }
interface SeedFile { sizeSets: Record<string, string[]>; categories: string[]; products: SeedProduct[] }

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../seed/catalog');

async function ensureSizeSets(sets: Record<string, string[]>): Promise<Map<string, { id: number; sizes: Map<string, number> }>> {
  const out = new Map<string, { id: number; sizes: Map<string, number> }>();
  for (const [name, labels] of Object.entries(sets)) {
    await db.insertInto('size_sets').values({ name }).ignore().execute();
    const set = await db.selectFrom('size_sets').select('id').where('name', '=', name).executeTakeFirstOrThrow();
    await db.insertInto('sizes').values(labels.map((label, i) => ({ size_set_id: set.id, label, sort_order: i + 1 }))).ignore().execute();
    const rows = await db.selectFrom('sizes').select(['id', 'label']).where('size_set_id', '=', set.id).execute();
    out.set(name, { id: set.id, sizes: new Map(rows.map((r) => [r.label, r.id])) });
  }
  return out;
}

async function ensureCategories(names: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const last = await db.selectFrom('categories').select((eb) => eb.fn.max('sort_order').as('m')).executeTakeFirst();
  let order = Number(last?.m ?? 0);
  for (const name of names) {
    const slug = slugify(name);
    await db.insertInto('categories').values({ name, slug, sort_order: ++order }).ignore().execute();
    const c = await db.selectFrom('categories').select('id').where('slug', '=', slug).executeTakeFirstOrThrow();
    out.set(name, c.id);
  }
  return out;
}

async function addProduct(p: SeedProduct, categoryId: number, set: { id: number; sizes: Map<string, number> }, publish: boolean): Promise<boolean> {
  if (await db.selectFrom('products').select('id').where('slug', '=', p.slug).executeTakeFirst()) return false;
  const sizeId = (label: string) => {
    const id = set.sizes.get(label);
    if (!id) throw new Error(`#${p.sheetNo} ${p.title}: size ${label} is not in size set ${p.sizeSet}`);
    return id;
  };
  // Photos first, outside the transaction (as the upload route does); removed again if the insert fails
  const photos: Array<{ colour: string; img: StoredImage }> = [];
  try {
    for (const c of p.colours) for (const file of c.photos) photos.push({ colour: c.name, img: await processPhoto(await readFile(join(DIR, 'images', file)), 'products/seed') });
    await withTx(async (trx) => {
      const r = await trx
        .insertInto('products')
        .values({
          title: p.title,
          slug: p.slug,
          description: p.description,
          category_id: categoryId,
          size_set_id: set.id,
          price_cents: p.priceCents,
          status: publish ? 'published' : 'draft',
          published_at: publish ? new Date() : null,
        })
        .executeTakeFirstOrThrow();
      const pid = Number(r.insertId);
      await trx.insertInto('product_sizes').values(p.sizes.map((s) => ({ product_id: pid, size_id: sizeId(s) }))).execute();
      await trx.insertInto('colours').values(p.colours.map((c, i) => ({ product_id: pid, name: c.name, hex: c.hex, sort_order: i + 1 }))).execute();
      const colourIds = new Map((await trx.selectFrom('colours').select(['id', 'name']).where('product_id', '=', pid).execute()).map((c) => [c.name, c.id]));
      const stock = p.colours.flatMap((c) => p.sizes.map((s) => ({ product_id: pid, colour_id: colourIds.get(c.name)!, size_id: sizeId(s), on_hand: c.stock[s] ?? 0, reserved: 0 })));
      await trx.insertInto('stock').values(stock).execute();
      if (photos.length) {
        await trx
          .insertInto('photos')
          .values(photos.map((ph, i) => ({ product_id: pid, colour_id: colourIds.get(ph.colour)!, storage_key: ph.img.baseKey, width: ph.img.width, height: ph.img.height, sort_order: i + 1, is_cover: i === 0 ? 1 : 0 })))
          .execute();
      }
      await sql`UPDATE products p JOIN categories c ON c.id = p.category_id
        SET p.search_text = LEFT(CONCAT_WS(' ', c.name, (SELECT GROUP_CONCAT(co.name SEPARATOR ' ') FROM colours co WHERE co.product_id = p.id)), 500)
        WHERE p.id = ${pid}`.execute(trx);
    });
  } catch (e) {
    await storage.remove(photos.flatMap((ph) => imageKeys(ph.img.baseKey)));
    throw e;
  }
  return true;
}

export async function seedCatalog(publish: boolean): Promise<void> {
  const data = JSON.parse(await readFile(join(DIR, 'products.json'), 'utf8')) as SeedFile;
  const sets = await ensureSizeSets(data.sizeSets);
  const cats = await ensureCategories(data.categories);
  let added = 0;
  for (const p of data.products) {
    const ok = await addProduct(p, cats.get(p.category)!, sets.get(p.sizeSet)!, publish);
    if (ok) added++;
    console.log(`${ok ? 'added  ' : 'skipped'} #${String(p.sheetNo).padStart(2)} ${p.title}${ok ? '' : ' (already there)'}`);
  }
  console.log(`catalog seed done: ${added} added, ${data.products.length - added} already there`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  seedCatalog(process.argv.includes('--publish'))
    // exit explicitly: the photo and perf modules keep timers open, so Node would otherwise never stop
    .then(async () => {
      await db.destroy();
      process.exit(0);
    })
    .catch(async (e) => {
      console.error(e);
      await db.destroy();
      process.exit(1);
    });
}
