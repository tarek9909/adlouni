import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { cache } from '../src/lib/cache.ts';
import { HomeObject, readHome } from '../src/lib/home-settings.ts';
import { imageKeys } from '../src/lib/images.ts';
import { rankAuto, weekStart, type Candidate } from '../src/services/home.ts';
import { createStaff, login, makeProduct, pngBuffer, resetDb, store, type Admin } from './helpers.ts';

/** The home page from the dashboard (docs/home-dynamic-plan.md). */
let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

const H = { 'X-Requested-With': 'adlouni-admin' };
const home = async () => (await store().get('/api/v1/store/home')).body;
const sections = async () => (await owner.get('/home-sections')).body;
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(200)]);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(200)]);
const put = (who: Admin, slot: string, file: Buffer, name: string, alt?: string) => {
  const r = who.agent.put(`/api/v1/admin/home-sections/media/${slot}`).set(H);
  if (alt !== undefined) r.field('alt', alt);
  return r.attach('file', file, name);
};
const onDisk = (key: string) => existsSync(join(process.env.MEDIA_DIR!, key));
async function wornPhoto(productId: number, colourId?: number) {
  const req = owner.agent.post(`/api/v1/admin/products/${productId}/photos`).set(H).field('kind', 'lifestyle');
  if (colourId) req.field('colourId', String(colourId));
  const r = await req.attach('files', await pngBuffer(400, 500), 'worn.png');
  expect(r.status).toBe(201);
  return (r.body.photos as { id: number; kind: string }[]).filter((p) => p.kind === 'lifestyle').at(-1)!.id;
}

describe('defaults', () => {
  it('an empty settings table shows the wording the store shipped with', async () => {
    const h = await home();
    expect(h.sections).toEqual(['sale', 'categories', 'featured', 'banners', 'week', 'spotlight', 'story', 'lookbook', 'services', 'statement']);
    expect(h.hero).toEqual({ video: null, poster: null, eyebrow: 'Saida · Since 1977', showSeal: true });
    expect(h.heroVideo).toBe(false);
    expect(h.copy.categories).toEqual({ eyebrow: 'The store', title: 'Shop by *category*', linkLabel: 'Explore' });
    expect(h.copy.featured).toEqual({ eyebrow: 'Chosen this week', title: 'Featured *pieces*' });
    expect(h.copy.lookbook).toEqual({ eyebrow: 'Lookbook', title: 'Worn *well*', hint: 'Tap a photo to shop the piece' });
    expect(h.copy.story.title).toBe('A house that welcomes\n*every generation.*');
    expect(h.copy.story.button).toEqual({ label: 'Watch the film', url: '/about#film', icon: 'play' });
    expect(h.copy.services.map((s: { title: string }) => s.title)).toEqual(['Cash on delivery', 'No account needed', 'Easy exchanges', 'Delivery across Lebanon']);
    expect(h.copy.statement).toMatchObject({ eyebrow: 'Dressed by family', signature: 'Hajj Samer Adlouni · Saida', link: { label: 'Our story', url: '/about' }, pill1: null, pill2: null });
    expect(h.copy.statement.sentence).toContain('[1]');
    expect(h.seo).toEqual({ title: 'Adlouni · Dressing Saida since 1977', description: 'Lebanese menswear since 1977. Cash on delivery, no account needed.' });
    const cfg = (await store().get('/api/v1/store/config')).body;
    expect(cfg.band).toEqual({ messages: ['Lebanese menswear since 1977', 'Cash on delivery on every order', 'No account needed', 'Easy exchanges', 'Delivery across Lebanon'], saleNote: true });
  });

  it('the branches figure shows the number of branches, reads Shop for one, and hides at none', async () => {
    expect((await home()).copy.story.figures).toEqual([
      { label: 'Since', value: '1977' },
      { label: 'Sizes up to', value: '6XL' },
    ]);
    await owner.patch('/settings', { branches: [{ name: 'Saida', address: 'Riad El Solh' }] }).expect(200);
    expect((await home()).copy.story.figures[1]).toEqual({ label: 'Shop', value: '1' });
    await owner.patch('/settings', { branches: [{ name: 'Saida', address: 'a' }, { name: 'Tyre', address: 'b' }] }).expect(200);
    expect((await home()).copy.story.figures[1]).toEqual({ label: 'Branches', value: '2' });
  });
});

describe('stored values', () => {
  it('older saves convert: a chosen piece becomes "I choose", empty means automatic; one damaged field keeps the rest', async () => {
    const p = await makeProduct();
    await db
      .insertInto('settings')
      .values({ key: 'home', value_json: JSON.stringify({ heroVideo: false, pieceOfWeek: { productId: p.productId, colourId: null }, spotlight: null, sale: { button: 'See it' }, featured: { limit: 99 } }) })
      .execute();
    cache.clear();
    const s = await sections();
    expect(s.heroVideo).toBe(false);
    expect(s.pieceOfWeek).toMatchObject({ mode: 'chosen', productId: p.productId });
    expect(s.spotlight).toMatchObject({ categoryId: null, productIds: [] });
    expect(s.sale.button).toBe('See it');
    // the damaged field falls back alone
    expect(s.featured).toEqual({ eyebrow: 'Chosen this week', title: 'Featured *pieces*', limit: 8 });
    expect(readHome({ pieceOfWeek: null }).pieceOfWeek.mode).toBe('auto');
    expect(readHome('not an object').sections).toHaveLength(10);
  });

  it('sections: duplicates are dropped and missing ones come back, shown, at the end', () => {
    const r = HomeObject.shape.sections.parse([
      { id: 'story', visible: false },
      { id: 'story', visible: true },
      { id: 'sale', visible: true },
    ]);
    expect(r.slice(0, 2)).toEqual([
      { id: 'story', visible: false },
      { id: 'sale', visible: true },
    ]);
    expect(r).toHaveLength(10);
    expect(r.slice(2).every((x) => x.visible)).toBe(true);
  });
});

describe('saving texts and choices', () => {
  it('a save changes only the sections sent; the store shows the new words; the band leads with the top bar text', async () => {
    let r = await owner.patch('/home-sections', { categories: { eyebrow: 'Browse', title: 'All *rails*', linkLabel: 'Open' } });
    expect(r.status).toBe(200);
    r = await owner.patch('/home-sections', { band: { lead: 'Free delivery this week', messages: ['Open Sundays'], saleNote: false } });
    expect(r.body.band).toEqual({ lead: 'Free delivery this week', messages: ['Open Sundays'], saleNote: false });
    expect(r.body.categories.title).toBe('All *rails*');
    const h = await home();
    expect(h.copy.categories).toEqual({ eyebrow: 'Browse', title: 'All *rails*', linkLabel: 'Open' });
    const cfg = (await store().get('/api/v1/store/config')).body;
    expect(cfg.topBarText).toBe('Free delivery this week');
    expect(cfg.band).toEqual({ messages: ['Free delivery this week', 'Open Sundays'], saleNote: false });
    // the owner's settings page sees the same top bar text
    expect((await owner.get('/settings')).body.topBarText).toBe('Free delivery this week');
    // the change is in the activity log
    const log = await db.selectFrom('activity_log').select('action').where('entity', '=', 'settings').where('action', '=', 'home_sections').execute();
    expect(log.length).toBe(2);
  });

  it('hidden sections are left out, and the order follows the dashboard', async () => {
    const p = await makeProduct();
    await db.updateTable('products').set({ is_featured: 1 }).where('id', '=', p.productId).execute();
    cache.clear();
    expect((await home()).featured).toHaveLength(1);
    const order = ['statement', 'story', 'featured', 'sale', 'categories', 'banners', 'week', 'spotlight', 'lookbook', 'services'];
    await owner.patch('/home-sections', { sections: order.map((id) => ({ id, visible: id !== 'featured' && id !== 'week' })) }).expect(200);
    const h = await home();
    expect(h.sections).toEqual(order.filter((id) => id !== 'featured' && id !== 'week'));
    expect(h.featured).toEqual([]);
    expect(h.pieceOfWeek).toBeNull();
  });

  it('refuses bad links, unknown sections, too many items and a chosen piece without a product', async () => {
    const bad = async (body: object) => (await owner.patch('/home-sections', body)).status;
    expect(await bad({ story: { button: { label: 'Go', url: 'javascript:alert(1)' } } })).toBe(400);
    expect(await bad({ statement: { link: { label: 'Go', url: '//evil.example' } } })).toBe(400);
    expect(await bad({ sections: [{ id: 'nope', visible: true }] })).toBe(400);
    expect(await bad({ services: Array.from({ length: 5 }, () => ({ icon: 'cash', title: 'x' })) })).toBe(400);
    expect(await bad({ services: [{ icon: 'rocket', title: 'x' }] })).toBe(400);
    expect(await bad({ band: { messages: Array.from({ length: 9 }, () => 'x') } })).toBe(400);
    expect(await bad({ featured: { limit: 3 } })).toBe(400);
    expect(await bad({ pieceOfWeek: { mode: 'chosen', productId: null } })).toBe(422);
    expect(await bad({ story: { button: { label: 'Visit', url: 'https://maps.example.com/x' } } })).toBe(200);
  });

  it('a save cannot point a photo slot at another file, but may change its description', async () => {
    await put(owner, 'story1', await pngBuffer(), 'a.png', 'The shop').expect(200);
    const key = (await sections()).story.photo1.key as string;
    const story = (await sections()).story;
    const r = await owner.patch('/home-sections', { story: { ...story, photo1: { key: 'home/someone-else', alt: 'Hajj Samer in the shop' }, photo2: { key: 'home/other', alt: 'x' } } });
    expect(r.status).toBe(200);
    expect(r.body.story.photo1).toMatchObject({ key, alt: 'Hajj Samer in the shop' });
    expect(r.body.story.photo2).toBeNull();
    expect((await home()).copy.story.photo1.alt).toBe('Hajj Samer in the shop');
  });
});

describe('photos and the banner video', () => {
  it('a photo uploads into its slot, replacing removes the old files, removing empties the slot', async () => {
    let r = await put(owner, 'spotPhoto', await pngBuffer(), 'spot.png', 'Coats on a rail');
    expect(r.status).toBe(200);
    const first = r.body.spotlight.photo.key as string;
    expect(first).toMatch(/^home\//);
    expect(r.body.spotlight.photo.alt).toBe('Coats on a rail');
    expect(imageKeys(first).every(onDisk)).toBe(true);
    r = await put(owner, 'spotPhoto', await pngBuffer(), 'spot2.png');
    const second = r.body.spotlight.photo.key as string;
    expect(second).not.toBe(first);
    expect(imageKeys(first).some(onDisk)).toBe(false);
    r = await owner.del('/home-sections/media/spotPhoto');
    expect(r.status).toBe(200);
    expect(r.body.spotlight.photo).toBeNull();
    expect(imageKeys(second).some(onDisk)).toBe(false);
  });

  it('the video must really be an MP4 or WebM; the store gets its address and type', async () => {
    expect((await put(owner, 'heroVideo', await pngBuffer(), 'film.mp4')).status).toBe(400);
    expect((await put(owner, 'heroVideo', Buffer.from('plain text pretending'), 'film.mp4')).status).toBe(400);
    let r = await put(owner, 'heroVideo', WEBM, 'film.webm');
    expect(r.status).toBe(200);
    expect(r.body.hero.video).toMatchObject({ type: 'video/webm', bytes: WEBM.length });
    const webmKey = r.body.hero.video.key as string;
    r = await put(owner, 'heroVideo', MP4, 'film.mov');
    expect(r.body.hero.video).toMatchObject({ type: 'video/mp4', bytes: MP4.length });
    expect(r.body.hero.video.key).toMatch(/\.mp4$/);
    expect(onDisk(r.body.hero.video.key)).toBe(true);
    expect(onDisk(webmKey)).toBe(false);
    const h = await home();
    expect(h.hero.video).toEqual({ url: `/media/${r.body.hero.video.key}`, type: 'video/mp4' });
    expect(h.heroVideo).toBe(true);
    // switched off: no video for the store, the file stays for later
    await owner.patch('/home-sections', { heroVideo: false }).expect(200);
    expect((await home()).hero.video).toBeNull();
    // a photo is refused in the video slot and a video in a photo slot
    expect((await put(owner, 'story2', MP4, 'x.mp4')).status).toBe(400);
  });

  it('a video over 40 MB is refused and nothing changes; an unknown slot is refused', async () => {
    const big = Buffer.concat([MP4, Buffer.alloc(40 * 1024 * 1024)]);
    expect((await put(owner, 'heroVideo', big, 'big.mp4')).status).toBe(413);
    expect((await sections()).hero.video).toBeNull();
    expect((await put(owner, 'bogus', await pngBuffer(), 'x.png')).status).toBe(400);
    expect((await owner.del('/home-sections/media/bogus')).status).toBe(400);
    expect((await owner.agent.put('/api/v1/admin/home-sections/media/story1').set(H)).status).toBe(422);
  });

  it('content editors may upload; viewers may not', async () => {
    await createStaff('editor@adlouni.test', { content: 'edit' });
    await createStaff('viewer@adlouni.test', { content: 'view' });
    const editor = await login('editor@adlouni.test', 'Staff-Password-1');
    const viewer = await login('viewer@adlouni.test', 'Staff-Password-1');
    expect((await put(viewer, 'pill1', await pngBuffer(), 'p.png')).status).toBe(403);
    expect((await put(editor, 'pill1', await pngBuffer(), 'p.png')).status).toBe(200);
    expect((await viewer.del('/home-sections/media/pill1')).status).toBe(403);
    expect((await home()).copy.statement.pill1).not.toBeNull();
    expect((await viewer.get('/home-sections/lookbook-photos')).status).toBe(200);
  });

  it('the security policy lets the page play videos from the photo storage', async () => {
    const r = await store().get('/api/v1/health');
    expect(r.headers['content-security-policy']).toMatch(/media-src 'self'/);
  });
});

describe('Piece of the week', () => {
  const cand = (id: number, o: Partial<Candidate> = {}): Candidate => ({ id, featured: false, publishedAt: id, sizesInStock: 3, worn: true, wornColourId: null, sold: 0, ...o });

  it('the automatic rule: worn and two sizes in stock, best seller first; then featured; then newest; last week’s piece is skipped', () => {
    expect(rankAuto([cand(1, { sold: 2 }), cand(2, { sold: 9 }), cand(3, { sold: 5, featured: true })], null)?.id).toBe(2);
    // ties go to featured, then newest
    expect(rankAuto([cand(1, { sold: 3 }), cand(2, { sold: 3, featured: true }), cand(3, { sold: 3 })], null)?.id).toBe(2);
    expect(rankAuto([cand(1), cand(3)], null)?.id).toBe(3);
    // one size left or no worn photo: not in the first group
    expect(rankAuto([cand(1, { sizesInStock: 1, sold: 50 }), cand(2, { worn: false, sold: 40 }), cand(3, { sold: 1 })], null)?.id).toBe(3);
    // skip last week's piece, unless it is the only one
    expect(rankAuto([cand(1, { sold: 9 }), cand(2, { sold: 1 })], 1)?.id).toBe(2);
    expect(rankAuto([cand(1, { sold: 9 })], 1)?.id).toBe(1);
    // fallbacks: a featured piece in stock, then the newest in stock, then nothing
    expect(rankAuto([cand(1, { worn: false, featured: true }), cand(2, { worn: false })], null)?.id).toBe(1);
    expect(rankAuto([cand(1, { worn: false }), cand(2, { worn: false, sizesInStock: 1 })], null)?.id).toBe(2);
    expect(rankAuto([cand(1, { worn: false, sizesInStock: 0 })], null)).toBeNull();
  });

  it('the week starts on Monday in the store’s time zone', () => {
    // Sunday 22:30 UTC is already Monday 00:30 in Beirut (UTC+2 in winter)
    expect(weekStart(new Date('2026-12-13T22:30:00Z'), 'Asia/Beirut')).toBe('2026-12-14');
    expect(weekStart(new Date('2026-12-13T21:30:00Z'), 'Asia/Beirut')).toBe('2026-12-07');
    expect(weekStart(new Date('2026-12-16T12:00:00Z'), 'UTC')).toBe('2026-12-14');
  });

  it('the weekly pick stays all week, a new week picks another piece, and a sold-out pick is replaced', async () => {
    const a = await makeProduct({ title: 'Piece A' });
    const b = await makeProduct({ title: 'Piece B' });
    await wornPhoto(a.productId);
    await wornPhoto(b.productId);
    cache.clear();
    const first = (await home()).pieceOfWeek.product.slug;
    const auto = (await db.selectFrom('settings').select('value_json').where('key', '=', 'homeAuto').executeTakeFirstOrThrow()).value_json as { week: string; productId: number };
    expect(auto.productId).toBe(first === 'piece-a' ? a.productId : b.productId);
    // the same week keeps it
    cache.clear();
    expect((await home()).pieceOfWeek.product.slug).toBe(first);
    // last week's pick: this week picks the other piece
    await db.updateTable('settings').set({ value_json: JSON.stringify({ ...auto, week: '2020-01-06' }) }).where('key', '=', 'homeAuto').execute();
    cache.clear();
    const next = (await home()).pieceOfWeek.product.slug;
    expect(next).not.toBe(first);
    // the kept piece sells out mid-week: another is picked
    const nextId = next === 'piece-a' ? a.productId : b.productId;
    await db.updateTable('stock').set({ on_hand: 0 }).where('product_id', '=', nextId).execute();
    cache.clear();
    expect((await home()).pieceOfWeek.product.slug).toBe(first);
  });

  it('a chosen piece shows the owner’s words and photo; sold out, the automatic pick shows and the dashboard says so', async () => {
    const mine = await makeProduct({ title: 'Mine', colours: ['Black', 'Blue'] });
    const other = await makeProduct({ title: 'Other' });
    await wornPhoto(other.productId);
    await put(owner, 'weekPhoto', await pngBuffer(), 'w.png', 'Worn in the shop').expect(200);
    const w = (await sections()).pieceOfWeek;
    await owner.patch('/home-sections', { pieceOfWeek: { ...w, mode: 'chosen', productId: mine.productId, colourId: mine.colours[1]!.id, title: 'The *coat*', text: 'Warm.' } }).expect(200);
    let h = await home();
    expect(h.pieceOfWeek).toMatchObject({ colourId: mine.colours[1]!.id, title: 'The *coat*', text: 'Warm.', eyebrow: 'Piece of the week', photo: { alt: 'Worn in the shop' } });
    expect(h.pieceOfWeek.product.slug).toBe('mine');
    expect((await sections()).pieceOfWeek.current).toMatchObject({ productId: mine.productId, source: 'chosen', colour: 'Blue' });
    await db.updateTable('stock').set({ on_hand: 0 }).where('product_id', '=', mine.productId).execute();
    cache.clear();
    h = await home();
    expect(h.pieceOfWeek.product.slug).toBe('other');
    // the owner's words and photo belong to their own piece, not the stand-in
    expect(h.pieceOfWeek).toMatchObject({ title: null, text: null, photo: null });
    expect((await sections()).pieceOfWeek.current).toMatchObject({ productId: other.productId, source: 'fallback' });
    expect((await sections()).pieceOfWeek.product).toMatchObject({ id: mine.productId, inStock: false });
  });
});

describe('spotlight and lookbook', () => {
  it('the spotlight fills {count} and {category} and may use its own photo', async () => {
    const p = await makeProduct({ category: 'Jackets' });
    for (const n of [2, 3, 4]) await makeProduct({ category: 'Jackets', title: `Jacket ${n}` });
    await put(owner, 'spotPhoto', await pngBuffer(), 's.png', 'Coats').expect(200);
    await owner.patch('/home-sections', { spotlight: { categoryId: p.categoryId, productIds: [], eyebrow: '{count} coats', button: 'See all {category}' } }).expect(200);
    cache.clear();
    const s = (await home()).spotlight;
    expect(s).toMatchObject({ eyebrow: '4 coats', button: 'See all jackets', photo: { alt: 'Coats' } });
  });

  it('chosen lookbook photos keep their order, are topped up to 4, and only worn photos are allowed', async () => {
    const ps = await Promise.all([1, 2, 3, 4, 5].map((i) => makeProduct({ title: `Look ${i}` })));
    const ids: number[] = [];
    for (const p of ps) ids.push(await wornPhoto(p.productId));
    cache.clear();
    expect((await home()).lookbook).toHaveLength(5);
    await owner.patch('/home-sections', { lookbook: { mode: 'chosen', photoIds: [ids[4], ids[0]] } }).expect(200);
    let look = (await home()).lookbook;
    expect(look.slice(0, 2).map((l: { id: number }) => l.id)).toEqual([ids[4], ids[0]]);
    expect(look).toHaveLength(4);
    await owner.patch('/home-sections', { lookbook: { mode: 'chosen', photoIds: [ids[3], ids[2], ids[1], ids[0], ids[4]] } }).expect(200);
    look = (await home()).lookbook;
    expect(look.map((l: { id: number }) => l.id)).toEqual([ids[3], ids[2], ids[1], ids[0], ids[4]]);
    // a hidden product's photo drops out
    await db.updateTable('products').set({ status: 'hidden' }).where('id', '=', ps[3]!.productId).execute();
    cache.clear();
    expect((await home()).lookbook.map((l: { id: number }) => l.id)).toEqual([ids[2], ids[1], ids[0], ids[4]]);
    // a product shot is not a lookbook photo
    const shot = await owner.agent.post(`/api/v1/admin/products/${ps[0]!.productId}/photos`).set(H).attach('files', await pngBuffer(400, 500), 'shot.png');
    const shotId = (shot.body.photos as { id: number; kind: string }[]).find((x) => x.kind === 'product')!.id;
    expect((await owner.patch('/home-sections', { lookbook: { mode: 'chosen', photoIds: [shotId] } })).status).toBe(422);
    // the dashboard lists the worn photos to choose from
    const list = (await owner.get('/home-sections/lookbook-photos')).body.items;
    expect(list.map((x: { id: number }) => x.id).sort()).toEqual([...ids].sort());
  });
});

describe('the home page head', () => {
  it('title and description come from the dashboard', async () => {
    await owner.patch('/home-sections', { seo: { title: 'Menswear in Saida · {store}', description: 'Family tailors since 1977.' } }).expect(200);
    const page = await store().get('/').set('Accept-Encoding', 'identity');
    expect(page.text).toContain('<title>Menswear in Saida · Adlouni</title>');
    expect(page.text).toContain('Family tailors since 1977.');
  });
});
