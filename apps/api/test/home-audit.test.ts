import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { seedShowcase } from '../src/db/seed-showcase.ts';
import { cache, ttlUntil } from '../src/lib/cache.ts';
import { homeSeo, isExternalLink, normalizeLink, readHome } from '../src/lib/home-settings.ts';
import { DEFAULT_STORE_NAME, SettingsSchema } from '../src/lib/settings.ts';
import { slideSale, slideState } from '../src/services/home.ts';
import { createStaff, login, makeProduct, pngBuffer, resetDb, store, type Admin } from './helpers.ts';

/** Audit phase 6: the home page, dashboard to store (docs/audit-fixes-plan.md). */
let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

const H = { 'X-Requested-With': 'adlouni-admin' };
const home = async () => (await store().get('/api/v1/store/home')).body;
const sections = async () => (await owner.get('/home-sections')).body;
async function wornPhoto(productId: number) {
  const r = await owner.agent.post(`/api/v1/admin/products/${productId}/photos`).set(H).field('kind', 'lifestyle').attach('files', await pngBuffer(400, 500), 'worn.png');
  expect(r.status).toBe(201);
  return (r.body.photos as { id: number; kind: string }[]).filter((p) => p.kind === 'lifestyle').at(-1)!.id;
}
/** Puts an existing product into a new sub-category of `parentId`. */
async function intoSub(productId: number, parentId: number, name = 'Parkas') {
  await db.insertInto('categories').values({ name, slug: name.toLowerCase(), parent_id: parentId }).ignore().execute();
  const sub = await db.selectFrom('categories').select('id').where('slug', '=', name.toLowerCase()).executeTakeFirstOrThrow();
  await db.updateTable('products').set({ category_id: sub.id }).where('id', '=', productId).execute();
  cache.clear();
  return sub.id;
}
const slide = (who: Admin, fields: Record<string, string>) => {
  const r = who.agent.post('/api/v1/admin/home-slides').set(H);
  for (const [k, v] of Object.entries(fields)) r.field(k, v);
  return pngBuffer().then((png) => r.attach('image', png, 's.png'));
};

describe('P6.1 Piece of the week that cannot show', () => {
  it('a hidden chosen piece falls back to the automatic pick, and the dashboard says so', async () => {
    const mine = await makeProduct({ title: 'Mine' });
    const other = await makeProduct({ title: 'Other' });
    await wornPhoto(other.productId);
    await owner.patch('/home-sections', { pieceOfWeek: { mode: 'chosen', productId: mine.productId, colourId: null } }).expect(200);
    expect((await home()).pieceOfWeek.product.slug).toBe('mine');
    await db.updateTable('products').set({ status: 'hidden' }).where('id', '=', mine.productId).execute();
    cache.clear();
    const h = await home();
    expect(h.pieceOfWeek).not.toBeNull();
    expect(h.pieceOfWeek.product.slug).toBe('other');
    const w = (await sections()).pieceOfWeek;
    expect(w.current).toMatchObject({ productId: other.productId, source: 'fallback' });
    expect(w.product).toMatchObject({ id: mine.productId, status: 'hidden' });
  });
});

describe('P6.2 a deleted Piece of the week colour', () => {
  it('does not block saves, is read as none, and the section saves again', async () => {
    const p = await makeProduct({ title: 'Coat', colours: ['Black', 'Blue'] });
    const blue = p.colours[1]!.id;
    await owner.patch('/home-sections', { pieceOfWeek: { mode: 'chosen', productId: p.productId, colourId: blue } }).expect(200);
    expect((await home()).pieceOfWeek.colourId).toBe(blue);
    await owner.del(`/products/${p.productId}/colours/${blue}`).expect(200);
    // toggling the film (another section) saves
    await owner.patch('/home-sections', { heroVideo: false }).expect(200);
    cache.clear();
    expect((await home()).pieceOfWeek.colourId).toBeNull();
    const w = (await sections()).pieceOfWeek;
    expect(w.colourId).toBeNull();
    expect(w.current).toMatchObject({ productId: p.productId, source: 'chosen', colour: null });
    // the section's own save, with what the dashboard now shows, works
    await owner.patch('/home-sections', { pieceOfWeek: { mode: 'chosen', productId: p.productId, colourId: w.colourId, title: 'The coat' } }).expect(200);
    // a colour that is not the product's still stops that section's save
    const other = await makeProduct({ title: 'Other' });
    expect((await owner.patch('/home-sections', { pieceOfWeek: { mode: 'chosen', productId: p.productId, colourId: other.colours[0]!.id } })).status).toBe(422);
  });
});

describe('P6.3 content access is enough for the pickers', () => {
  it('an editor with content only can read the three short lists; others cannot', async () => {
    await makeProduct({ title: 'Coat', category: 'Coats' });
    await owner.post('/promotions', { name: 'Winter', kind: 'percent', value: 10, startsAt: new Date(Date.now() - 1000) }).expect(201);
    await createStaff('editor@adlouni.test', { content: 'edit' });
    await createStaff('viewer@adlouni.test', { content: 'view' });
    await createStaff('nobody@adlouni.test', { orders: 'edit' });
    const editor = await login('editor@adlouni.test', 'Staff-Password-1');
    const viewer = await login('viewer@adlouni.test', 'Staff-Password-1');
    const nobody = await login('nobody@adlouni.test', 'Staff-Password-1');
    for (const who of [editor, viewer]) {
      const cats = await who.get('/home-sections/categories-brief');
      expect(cats.status).toBe(200);
      expect(cats.body.items[0]).toMatchObject({ name: 'Coats', isVisible: true, published: 1, inStock: 1 });
      const prods = await who.get('/home-sections/products-search?q=coat');
      expect(prods.status).toBe(200);
      expect(prods.body.items).toHaveLength(1);
      expect(prods.body.items[0]).toMatchObject({ title: 'Coat', category: 'Coats', stock_available: 30 });
      const promos = await who.get('/home-sections/promotions-brief');
      expect(promos.status).toBe(200);
      expect(promos.body.items[0]).toMatchObject({ name: 'Winter', status: 'running' });
    }
    // the screens those lists used to come from are closed to this editor, which is why the briefs exist
    for (const url of ['/categories', '/products', '/promotions']) expect((await editor.get(url)).status).toBe(403);
    for (const url of ['/home-sections/categories-brief', '/home-sections/products-search', '/home-sections/promotions-brief']) expect((await nobody.get(url)).status).toBe(403);
  });

  it('the product list can be limited to a category and its sub-categories, and leaves out unpublished pieces', async () => {
    const parent = await makeProduct({ category: 'Coats', title: 'Top coat' });
    const kid = await makeProduct({ category: 'Coats', title: 'Parka coat' });
    await makeProduct({ category: 'Shirts', title: 'Plain shirt' });
    await makeProduct({ category: 'Coats', title: 'Draft coat', status: 'draft' });
    await intoSub(kid.productId, parent.categoryId);
    const r = await owner.get(`/home-sections/products-search?categoryId=${parent.categoryId}`);
    expect(r.body.items.map((x: { title: string }) => x.title).sort()).toEqual(['Parka coat', 'Top coat']);
  });
});

describe('P6.4 the dashboard says what the store shows', () => {
  it('each slide carries the state the store applies, and every live slide is sent', async () => {
    for (let i = 1; i <= 7; i++) await slide(owner, { title: `Slide ${i}`, isActive: i === 6 ? 'false' : 'true' }).then((r) => expect(r.status).toBe(201));
    const list = (await owner.get('/home-slides')).body.items as { title: string; state: string }[];
    expect(list.filter((s) => s.state === 'shown')).toHaveLength(6);
    expect(list.find((s) => s.title === 'Slide 6')!.state).toBe('off');
    // the store gets all six live slides (no cap on this side)
    expect((await home()).slides).toHaveLength(6);
  });
  it('slideState: off, scheduled, expired, sale ended, shown', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const t = (n: number) => new Date(now.getTime() + n * 3600_000);
    const base = { is_active: 1, starts_at: null, ends_at: null, keep_after_sale: 0, promotion_id: null, promo_starts_at: null, promo_ends_at: null, promo_paused: null };
    expect(slideState(base, now)).toBe('shown');
    expect(slideState({ ...base, is_active: 0 }, now)).toBe('off');
    expect(slideState({ ...base, starts_at: t(1) }, now)).toBe('scheduled');
    expect(slideState({ ...base, ends_at: t(-1) }, now)).toBe('expired');
    const sale = { ...base, promotion_id: 1, promo_starts_at: t(-5), promo_ends_at: t(-1) };
    expect(slideState(sale, now)).toBe('sale_ended');
    expect(slideState({ ...sale, keep_after_sale: 1 }, now)).toBe('shown');
  });
});

describe('P6.5, P6.6, P6.7 the Spotlight', () => {
  const four = async (category: string) => Promise.all([1, 2, 3, 4].map((i) => makeProduct({ category, title: `${category} ${i}` })));

  it('a parent whose pieces are all in sub-categories still shows, counted with them', async () => {
    const ps = await four('Coats');
    const parent = ps[0]!.categoryId;
    await owner.patch('/home-sections', { spotlight: { categoryId: parent, productIds: [], eyebrow: '{count} pieces', button: 'Shop {category}' } }).expect(200);
    for (const p of ps) await intoSub(p.productId, parent);
    const h = await home();
    expect(h.spotlight.category.id).toBe(parent);
    expect(h.spotlight.items).toHaveLength(4);
    expect(h.spotlight.eyebrow).toBe('4 pieces');
    expect(h.categories.find((c: { id: number }) => c.id === parent).product_count).toBe(4);
    // the dashboard's list counts the same way
    const brief = (await owner.get('/home-sections/categories-brief')).body.items.find((c: { id: number }) => c.id === parent);
    expect(brief).toMatchObject({ published: 4, inStock: 4 });
    expect((await sections()).spotlight.current).toMatchObject({ categoryId: parent, count: 4, source: 'chosen' });
  });

  it('pieces outside the category are refused, and ignored if the piece moved away later', async () => {
    const coats = await four('Coats');
    const shirt = await makeProduct({ category: 'Shirts', title: 'Plain shirt' });
    const r = await owner.patch('/home-sections', { spotlight: { categoryId: coats[0]!.categoryId, productIds: [shirt.productId] } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('piece_outside_category');
    // chosen pieces inside it are fine, sub-categories included
    await owner.patch('/home-sections', { spotlight: { categoryId: coats[0]!.categoryId, productIds: [coats[3]!.productId, coats[1]!.productId] } }).expect(200);
    expect((await home()).spotlight.items.slice(0, 2).map((c: { slug: string }) => c.slug)).toEqual(['coats-4', 'coats-2']);
    // the owner's piece is moved to another category: the store stops showing it there
    await db.updateTable('products').set({ category_id: shirt.categoryId }).where('id', '=', coats[3]!.productId).execute();
    cache.clear();
    const slugs = (await home()).spotlight?.items.map((c: { slug: string }) => c.slug) ?? [];
    expect(slugs).not.toContain('coats-4');
  });

  it('fewer than four pieces to show hides the section; four fill the grid, the owner’s pieces first', async () => {
    const ps = await Promise.all([1, 2, 3].map((i) => makeProduct({ category: 'Coats', title: `Coat ${i}` })));
    expect((await home()).spotlight).toBeNull();
    // a sold-out piece does not fill a place
    const sold = await makeProduct({ category: 'Coats', title: 'Coat 4', stock: 0 });
    expect((await home()).spotlight).toBeNull();
    await makeProduct({ category: 'Coats', title: 'Coat 5' });
    await owner.patch('/home-sections', { spotlight: { categoryId: ps[0]!.categoryId, productIds: [ps[2]!.productId] } }).expect(200);
    const h = await home();
    expect(h.spotlight.items).toHaveLength(4);
    expect(h.spotlight.items[0].slug).toBe('coat-3');
    expect(h.spotlight.items.map((c: { slug: string }) => c.slug)).not.toContain('coat-4');
    expect(sold.productId).toBeGreaterThan(0);
  });

  it('a chosen category that cannot show hands over to another that can, and the dashboard says so', async () => {
    const coats = await four('Coats');
    const shirts = await four('Shirts');
    await owner.patch('/home-sections', { spotlight: { categoryId: shirts[0]!.categoryId, productIds: [] } }).expect(200);
    expect((await home()).spotlight.category.id).toBe(shirts[0]!.categoryId);
    await db.updateTable('categories').set({ is_visible: 0 }).where('id', '=', shirts[0]!.categoryId).execute();
    cache.clear();
    expect((await home()).spotlight.category.id).toBe(coats[0]!.categoryId);
    expect((await sections()).spotlight.current).toMatchObject({ categoryId: coats[0]!.categoryId, source: 'fallback' });
    const brief = (await owner.get('/home-sections/categories-brief')).body.items.find((c: { id: number }) => c.id === shirts[0]!.categoryId);
    expect(brief.isVisible).toBe(false);
  });
});

describe('P6.10 countdown slides', () => {
  const promo = (startsAt: Date, endsAt: Date | null) => owner.post('/promotions', { name: 'Sale', kind: 'percent', value: 20, startsAt, endsAt }).expect(201).then((r) => r.body.id as number);

  it('runs a countdown only while the promotion runs; scheduled says when it starts', async () => {
    const running = await promo(new Date(Date.now() - 3600_000), new Date(Date.now() + 3600_000));
    const later = await promo(new Date(Date.now() + 7200_000), new Date(Date.now() + 9000_000));
    await slide(owner, { title: 'Now', promotionId: String(running) }).then((r) => expect(r.status).toBe(201));
    await slide(owner, { title: 'Soon', promotionId: String(later) }).then((r) => expect(r.status).toBe(201));
    cache.clear();
    const slides = (await home()).slides as { title: string; countdown_to: string | null; countdown_from: string | null }[];
    const now = slides.find((s) => s.title === 'Now')!;
    expect(now.countdown_to).not.toBeNull();
    expect(now.countdown_from).toBeNull();
    const soon = slides.find((s) => s.title === 'Soon')!;
    expect(soon.countdown_to).toBeNull();
    expect(soon.countdown_from).not.toBeNull();
    const list = (await owner.get('/home-slides')).body.items as { title: string; sale_state: string }[];
    expect(list.find((s) => s.title === 'Now')!.sale_state).toBe('running');
    expect(list.find((s) => s.title === 'Soon')!.sale_state).toBe('scheduled');
  });

  it('hides the slide once its sale has ended, unless “keep after the sale” is ticked', async () => {
    const id = await promo(new Date(Date.now() - 7200_000), new Date(Date.now() + 3600_000));
    const made = await slide(owner, { title: 'Sale slide', promotionId: String(id) });
    const slideId = made.body.id as number;
    cache.clear();
    expect((await home()).slides.map((s: { title: string }) => s.title)).toEqual(['Sale slide']);
    await db.updateTable('promotions').set({ ends_at: new Date(Date.now() - 1000) }).where('id', '=', id).execute();
    cache.clear();
    expect((await home()).slides).toEqual([]);
    expect((await owner.get('/home-slides')).body.items[0]).toMatchObject({ state: 'sale_ended', sale_state: 'ended' });
    const kept = await owner.patch(`/home-slides/${slideId}`, { keepAfterSale: true });
    expect(kept.status).toBe(200);
    expect(kept.body.keep_after_sale).toBe(true);
    const s = (await home()).slides;
    expect(s).toHaveLength(1);
    // no countdown for a sale that is over
    expect(s[0].countdown_to).toBeNull();
    expect((await owner.get('/home-slides')).body.items[0].state).toBe('shown');
  });

  it('slideSale reads the promotion’s state', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const t = (n: number) => new Date(now.getTime() + n * 3600_000);
    expect(slideSale({ promotion_id: null, promo_starts_at: null, promo_ends_at: null, promo_paused: null }, now)).toBe('none');
    expect(slideSale({ promotion_id: 1, promo_starts_at: t(-2), promo_ends_at: t(2), promo_paused: 0 }, now)).toBe('running');
    expect(slideSale({ promotion_id: 1, promo_starts_at: t(1), promo_ends_at: null, promo_paused: 0 }, now)).toBe('scheduled');
    expect(slideSale({ promotion_id: 1, promo_starts_at: t(-2), promo_ends_at: t(2), promo_paused: 1 }, now)).toBe('paused');
    expect(slideSale({ promotion_id: 1, promo_starts_at: t(-3), promo_ends_at: t(-1), promo_paused: 0 }, now)).toBe('ended');
  });
});

describe('P6.11 slide and home links', () => {
  it('normalizeLink: paths, https, wa.me, tel and mailto are kept or tidied; the rest is refused', () => {
    expect(normalizeLink('/c/jackets')).toBe('/c/jackets');
    expect(normalizeLink('c/jackets')).toBe('/c/jackets');
    expect(normalizeLink('products/relaxed-hoodie')).toBe('/products/relaxed-hoodie');
    expect(normalizeLink('www.example.com/x')).toBe('https://www.example.com/x');
    expect(normalizeLink('wa.me/96170123456')).toBe('https://wa.me/96170123456');
    expect(normalizeLink('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(normalizeLink('tel:+96170123456')).toBe('tel:+96170123456');
    expect(normalizeLink('mailto:hello@example.com')).toBe('mailto:hello@example.com');
    for (const bad of ['', 'javascript:alert(1)', '//evil.example', 'example.com', 'data:text/html,x', 'two words', 'ftp://x.com/a', 'tel:abc']) expect(normalizeLink(bad), bad).toBeNull();
    expect(isExternalLink('/c/jackets')).toBe(false);
    expect(isExternalLink('https://x.com')).toBe(true);
    expect(isExternalLink('tel:+9617')).toBe(true);
  });

  it('a slide saves the cleaned link and refuses a broken one', async () => {
    let r = await slide(owner, { title: 'A', linkUrl: 'c/jackets', secondButtonText: 'Chat', secondButtonUrl: 'wa.me/96170123456' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ link_url: '/c/jackets', second_button_url: 'https://wa.me/96170123456' });
    r = await slide(owner, { title: 'B', linkUrl: 'javascript:alert(1)' });
    expect(r.status).toBe(400);
    const id = (await slide(owner, { title: 'C' })).body.id as number;
    expect((await owner.patch(`/home-slides/${id}`, { linkUrl: 'www.example.com' })).body.link_url).toBe('https://www.example.com');
    expect((await owner.patch(`/home-slides/${id}`, { linkUrl: 'tel:+96170123456' })).body.link_url).toBe('tel:+96170123456');
    expect((await owner.patch(`/home-slides/${id}`, { linkUrl: 'not a link' })).status).toBe(400);
    expect((await owner.patch(`/home-slides/${id}`, { linkUrl: null })).body.link_url).toBeNull();
  });

  it('the home page’s own links are cleaned the same way', async () => {
    const r = await owner.patch('/home-sections', { story: { button: { label: 'Visit', url: 'www.example.com/map', icon: 'arrow' } } });
    expect(r.status).toBe(200);
    expect(r.body.story.button.url).toBe('https://www.example.com/map');
    expect((await owner.patch('/home-sections', { statement: { link: { label: 'Go', url: 'javascript:x' } } })).status).toBe(400);
  });
});

describe('P6.12 two editors saving at once', () => {
  it('every change is kept', async () => {
    const edits: Array<[string, object]> = [
      ['sale', { button: 'Sale one' }],
      ['categories', { eyebrow: 'A', title: 'B', linkLabel: 'C' }],
      ['featured', { eyebrow: 'F', title: 'G', limit: 6 }],
      ['lookbook', { mode: 'auto', eyebrow: 'Look', title: 'Book', hint: 'tap' }],
      ['seo', { title: 'Tab', description: 'Desc' }],
      ['statement', { eyebrow: 'Fam', sentence: 'Hello [1] there [2]', signature: 'Me', link: null }],
    ];
    const answers = await Promise.all(edits.map(([k, v]) => owner.patch('/home-sections', { [k]: v })));
    expect(answers.map((a) => a.status)).toEqual(edits.map(() => 200));
    const s = await sections();
    expect(s.sale.button).toBe('Sale one');
    expect(s.categories.eyebrow).toBe('A');
    expect(s.featured.limit).toBe(6);
    expect(s.lookbook.eyebrow).toBe('Look');
    expect(s.seo.title).toBe('Tab');
    expect(s.statement.signature).toBe('Me');
  });

  it('a save does not use a settings copy that is already out of date', async () => {
    await sections(); // fills the settings cache
    await db
      .insertInto('settings')
      .values({ key: 'home', value_json: JSON.stringify({ sale: { button: 'Changed elsewhere' } }) })
      .onDuplicateKeyUpdate({ value_json: JSON.stringify({ sale: { button: 'Changed elsewhere' } }) })
      .execute();
    await owner.patch('/home-sections', { seo: { title: 'T', description: 'D' } }).expect(200);
    const s = await sections();
    expect(s.sale.button).toBe('Changed elsewhere');
    expect(s.seo.title).toBe('T');
  });
});

describe('P6.13 Settings cannot write the home page', () => {
  it('PATCH /settings refuses home and homeAuto, and still saves the rest', async () => {
    for (const body of [{ home: { heroVideo: false } }, { home: {} }, { homeAuto: null }]) {
      const r = await owner.patch('/settings', body);
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('use_home_page');
    }
    expect((await owner.patch('/settings', { topBarText: 'Free delivery' })).status).toBe(200);
    expect((await sections()).heroVideo).toBe(true);
  });
});

describe('P6.14 the showcase seed', () => {
  it('running it twice adds no photos, also for a colour the product does not have', async () => {
    const data = JSON.parse(readFileSync(join(import.meta.dirname, '../seed/catalog/showcase.json'), 'utf8')) as { lifestyle: Array<{ product: string; colour: string }> };
    const entry = data.lifestyle[0]!;
    await makeProduct({ title: entry.product, colours: ['Not in the seed'] });
    await db.updateTable('products').set({ slug: entry.product }).where('title', '=', entry.product).execute();
    const count = async () => Number((await db.selectFrom('photos').select((eb) => eb.fn.countAll<number>().as('n')).where('kind', '=', 'lifestyle').executeTakeFirstOrThrow()).n);
    await seedShowcase();
    const first = await count();
    expect(first).toBeGreaterThan(0);
    await seedShowcase();
    expect(await count()).toBe(first);
    const slides = Number((await db.selectFrom('home_slides').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()).n);
    await seedShowcase();
    expect(Number((await db.selectFrom('home_slides').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()).n)).toBe(slides);
  }, 120_000);
});

describe('P6.18 sale changes show at once', () => {
  it('ttlUntil keeps a value until the next promotion change, and at most the ceiling', () => {
    const now = 1_000_000;
    expect(ttlUntil(now + 5_000, 60_000, now)).toBe(5_000);
    expect(ttlUntil(now + 500_000, 60_000, now)).toBe(60_000);
    expect(ttlUntil(Infinity, 60_000, now)).toBe(60_000);
    expect(ttlUntil(now - 10, 60_000, now)).toBe(0);
  });

  it('a promotion that ends shows up in the home data without anything else changing', async () => {
    await makeProduct({ title: 'Coat' });
    const id = (await owner.post('/promotions', { name: 'Flash', kind: 'percent', value: 20, startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + 1500) }).expect(201)).body.id;
    cache.clear();
    expect((await home()).promotions.map((p: { id: number }) => p.id)).toEqual([id]);
    await new Promise((r) => setTimeout(r, 1800));
    expect((await home()).promotions).toEqual([]);
  });

  it('pages are always revalidated, carry an ETag, and answer 304 while nothing changed', async () => {
    const first = await store().get('/').set('Accept-Encoding', 'identity');
    expect(first.status).toBe(200);
    expect(first.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
    const etag = first.headers.etag as string;
    expect(etag).toMatch(/^W\/"/);
    const again = await store().get('/').set('Accept-Encoding', 'identity').set('If-None-Match', etag);
    expect(again.status).toBe(304);
    await owner.patch('/home-sections', { seo: { title: 'A new title · {store}', description: 'Changed.' } }).expect(200);
    const changed = await store().get('/').set('Accept-Encoding', 'identity').set('If-None-Match', etag);
    expect(changed.status).toBe(200);
    expect(changed.headers.etag).not.toBe(etag);
  });
});

describe('P6.19 one home title and description', () => {
  it('the page’s head and /store/home carry the same words, with the store’s name filled in', async () => {
    const s = (await owner.get('/settings')).body;
    await owner.patch('/settings', { store: { ...s.store, name: 'House of Adlouni' } }).expect(200);
    await owner.patch('/home-sections', { seo: { title: '{store} · Menswear in Saida', description: 'Family tailors since 1977.' } }).expect(200);
    const h = await home();
    expect(h.seo).toEqual({ title: 'House of Adlouni · Menswear in Saida', description: 'Family tailors since 1977.' });
    const page = (await store().get('/').set('Accept-Encoding', 'identity')).text;
    expect(page).toContain(`<title>${h.seo.title}</title>`);
    expect(page).toContain(`<meta name="description" content="${h.seo.description}">`);
  });

  it('homeSeo fills {store}, and the default store name is one constant', () => {
    expect(homeSeo(readHome({ seo: { title: '{store} home', description: 'About {store}.' } }), 'Shop')).toEqual({ title: 'Shop home', description: 'About Shop.' });
    expect(SettingsSchema.shape.store.parse(undefined).name).toBe(DEFAULT_STORE_NAME);
    expect(DEFAULT_STORE_NAME).toBe('Adlouni');
  });
});

describe('deleting things the home page points at', () => {
  it('a deleted Spotlight category: the home page and the dashboard keep working', async () => {
    const spare = (await owner.post('/categories', { name: 'Spare' }).expect(201)).body.id as number;
    await owner.patch('/home-sections', { spotlight: { categoryId: spare, productIds: [] } }).expect(200);
    await owner.del(`/categories/${spare}`).expect(204);
    cache.clear();
    expect((await store().get('/api/v1/store/home')).status).toBe(200);
    const s = await sections();
    expect(s.spotlight.categoryId).toBeNull();
    await owner.patch('/home-sections', { spotlight: { categoryId: s.spotlight.categoryId, productIds: [], eyebrow: s.spotlight.eyebrow, button: s.spotlight.button } }).expect(200);
    await owner.patch('/home-sections', { heroVideo: false }).expect(200);
  });

  it('a deleted lookbook photo drops out of the page and out of the dashboard’s list, and the section saves', async () => {
    const ps = await Promise.all([1, 2, 3, 4, 5].map((i) => makeProduct({ title: `Look ${i}` })));
    const ids: number[] = [];
    for (const p of ps) ids.push(await wornPhoto(p.productId));
    await owner.patch('/home-sections', { lookbook: { mode: 'chosen', photoIds: ids } }).expect(200);
    await owner.del(`/products/${ps[1]!.productId}/photos/${ids[1]}`).expect(200);
    cache.clear();
    expect((await home()).lookbook.map((l: { id: number }) => l.id)).toEqual([ids[0], ids[2], ids[3], ids[4]]);
    const l = (await sections()).lookbook;
    expect(l.photoIds).toEqual([ids[0], ids[2], ids[3], ids[4]]);
    await owner.patch('/home-sections', { lookbook: { mode: 'chosen', photoIds: l.photoIds, eyebrow: l.eyebrow, title: l.title, hint: l.hint } }).expect(200);
  });
});
