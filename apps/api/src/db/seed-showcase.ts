/**
 * Loads the client's model photos and home page content (seed/catalog/showcase.json) into a
 * development database, so the restyled store looks like the live one:
 *
 *   npm run db:seed:showcase        (after db:seed:catalog -- --publish)
 *
 * - lifestyle photos on their product and colour (photos.kind = 'lifestyle')
 * - category photos and blurbs
 * - the home carousel slides and the lifestyle banners
 *
 * Safe to run more than once: a product colour that already has lifestyle photos, a category that
 * already has a photo or blurb, and slides or banners with the same title are left alone.
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { db } from './index.ts';
import { cache, TAGS } from '../lib/cache.ts';
import { processPhoto } from '../lib/image-queue.ts';

interface Showcase {
  lifestyle: Array<{ product: string; colour: string; files: string[] }>;
  categories: Array<{ slug: string; image: string | null; blurb: string }>;
  slides: Array<{ title: string; text: string; button: string; link: string; image: string }>;
  banners: Array<{ title: string; text: string; button: string; link: string; image: string }>;
}

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../seed/catalog');
const photo = async (file: string, folder: string) => processPhoto(await readFile(join(DIR, 'lifestyle', file)), folder);

export async function seedShowcase(): Promise<void> {
  const data = JSON.parse(await readFile(join(DIR, 'showcase.json'), 'utf8')) as Showcase;

  let photos = 0;
  for (const l of data.lifestyle) {
    const p = await db.selectFrom('products').select('id').where('slug', '=', l.product).executeTakeFirst();
    if (!p) {
      console.log(`skipped lifestyle ${l.product}: product not found (run db:seed:catalog first)`);
      continue;
    }
    const colour = await db.selectFrom('colours').select('id').where('product_id', '=', p.id).where('name', '=', l.colour).executeTakeFirst();
    const has = await db.selectFrom('photos').select('id').where('product_id', '=', p.id).where('kind', '=', 'lifestyle').where('colour_id', colour ? '=' : 'is', colour?.id ?? null).executeTakeFirst();
    if (has) continue;
    const max = await db.selectFrom('photos').select((eb) => eb.fn.max('sort_order').as('m')).where('product_id', '=', p.id).executeTakeFirst();
    let order = Number(max?.m ?? 0);
    for (const f of l.files) {
      const img = await photo(f, `products/${p.id}`);
      await db.insertInto('photos').values({ product_id: p.id, colour_id: colour?.id ?? null, kind: 'lifestyle', storage_key: img.baseKey, width: img.width, height: img.height, sort_order: ++order, is_cover: 0 }).execute();
      photos++;
    }
  }
  console.log(`lifestyle photos added: ${photos}`);

  for (const c of data.categories) {
    const row = await db.selectFrom('categories').select(['id', 'image_key', 'blurb']).where('slug', '=', c.slug).executeTakeFirst();
    if (!row) continue;
    const set: { blurb?: string; image_key?: string } = {};
    if (!row.blurb) set.blurb = c.blurb;
    if (!row.image_key && c.image) set.image_key = (await photo(c.image, 'categories')).baseKey;
    if (Object.keys(set).length) await db.updateTable('categories').set(set).where('id', '=', row.id).execute();
  }
  console.log('categories: photos and blurbs set');

  const addSlides = async (items: Showcase['slides'], placement: 'carousel' | 'banner') => {
    let n = 0;
    for (const s of items) {
      if (await db.selectFrom('home_slides').select('id').where('title', '=', s.title).where('placement', '=', placement).executeTakeFirst()) continue;
      const img = await photo(s.image, 'slides');
      const max = await db.selectFrom('home_slides').select((eb) => eb.fn.max('sort_order').as('m')).executeTakeFirst();
      await db
        .insertInto('home_slides')
        .values({ placement, image_key: img.baseKey, title: s.title, text: s.text, button_text: s.button, link_url: s.link, sort_order: Number(max?.m ?? 0) + 1, is_active: 1 })
        .execute();
      n++;
    }
    return n;
  };
  console.log(`slides added: ${await addSlides(data.slides, 'carousel')}, banners added: ${await addSlides(data.banners, 'banner')}`);
  cache.invalidate(TAGS.catalog);
  cache.invalidate(TAGS.content);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  seedShowcase()
    // exit explicitly: the photo and perf modules keep timers open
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
