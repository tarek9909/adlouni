/**
 * Moves the home page's photos and banner video into the dashboard (docs/home-dynamic-plan.md §7):
 *
 *   npm run db:seed:home-media
 *
 * - the banner video and its still image, the two "Our story" photos and the two small photos in
 *   "Dressed by family" are uploaded to the photo storage and set in settings.home
 * - the "Dressed by family" headline becomes the first carousel slide, with its "Our story" button
 *
 * Safe to run more than once: a slot that already has a file and an existing slide with the same
 * title are left alone. Run it once on each database (development, tests and production).
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { db } from './index.ts';
import { cache, TAGS } from '../lib/cache.ts';
import { MEDIA_SLOTS, type Home, type MediaSlot } from '../lib/home-settings.ts';
import { processPhoto } from '../lib/image-queue.ts';
import { getSettings, saveSettings } from '../lib/settings.ts';
import { storage } from '../lib/storage.ts';
import { randomString } from '../lib/util.ts';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../seed/home');

const PHOTOS: Array<[MediaSlot, string, string]> = [
  ['heroPoster', 'hero-poster.jpg', ''],
  ['story1', 'family.jpg', 'Hajj Samer Adlouni seated in the shop, with his three sons standing behind him'],
  ['story2', 'shopfront.jpg', 'The Adlouni shopfront at night'],
  ['pill1', 'founder.jpg', ''],
  ['pill2', 'youngest.jpg', ''],
];

const BRAND_SLIDE = {
  title: 'Dressed by family.',
  text: 'Lebanese menswear since 1977, from the eldest to the youngest. Pay cash when it arrives.',
  second_button_text: 'Our story',
  second_button_url: '/about',
};

export async function seedHomeMedia(): Promise<void> {
  const { home } = await getSettings(db, true);
  const next: Home = structuredClone(home);
  const done: string[] = [];
  const slotOf = (slot: MediaSlot) => {
    const [sec, field] = MEDIA_SLOTS[slot];
    return [next[sec] as Record<string, unknown>, field] as const;
  };

  const [heroSec, videoField] = slotOf('heroVideo');
  if (!heroSec[videoField]) {
    const body = await readFile(join(DIR, 'hero.mp4'));
    const key = `home/${Date.now().toString(36)}-${randomString(10)}.mp4`;
    await storage.put(key, body, 'video/mp4');
    heroSec[videoField] = { key, type: 'video/mp4', bytes: body.length };
    done.push('banner video');
  }
  for (const [slot, file, alt] of PHOTOS) {
    const [sec, field] = slotOf(slot);
    if (sec[field]) continue;
    const img = await processPhoto(await readFile(join(DIR, file)), 'home');
    sec[field] = { key: img.baseKey, alt };
    done.push(slot);
  }
  if (done.length) await saveSettings(db, { home: next }, null);

  // the brand headline, first in the carousel, over the same still image as the video
  const exists = await db.selectFrom('home_slides').select('id').where('title', '=', BRAND_SLIDE.title).where('placement', '=', 'carousel').executeTakeFirst();
  if (!exists) {
    const first = await db.selectFrom('home_slides').select(['button_text', 'link_url', 'sort_order']).where('placement', '=', 'carousel').orderBy('sort_order').executeTakeFirst();
    const img = await processPhoto(await readFile(join(DIR, 'hero-poster.jpg')), 'slides');
    await db
      .insertInto('home_slides')
      .values({
        placement: 'carousel',
        image_key: img.baseKey,
        ...BRAND_SLIDE,
        // the same first button the store showed on this headline before: the first slide's
        button_text: first?.button_text ?? 'Shop now',
        link_url: first?.link_url ?? '/sale',
        is_active: 1,
        sort_order: (first?.sort_order ?? 1) - 1,
      })
      .execute();
    done.push('"Dressed by family." slide');
  }
  cache.invalidate(TAGS.settings, TAGS.content);
  console.log(done.length ? `home page: added ${done.join(', ')}` : 'home page: everything already in place');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  seedHomeMedia()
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
