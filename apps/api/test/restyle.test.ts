import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { cache } from '../src/lib/cache.ts';
import { createStaff, login, makeProduct, pngBuffer, resetDb, store, type Admin } from './helpers.ts';

/**
 * The store restyle (docs/store-restyle-plan.md, section 3): category blurbs, lifestyle photos,
 * richer product cards, the in-stock filter, the home page's chosen sections, branches, and the
 * About us page at /about.
 */
let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

const H = { 'X-Requested-With': 'adlouni-admin' };
async function addPhotos(productId: number, opts: { kind?: 'product' | 'lifestyle'; colourId?: number; count?: number } = {}) {
  const req = owner.agent.post(`/api/v1/admin/products/${productId}/photos`).set(H);
  if (opts.kind) req.field('kind', opts.kind);
  if (opts.colourId) req.field('colourId', String(opts.colourId));
  for (let i = 0; i < (opts.count ?? 1); i++) req.attach('files', await pngBuffer(400, 500), `p${i}.png`);
  const r = await req;
  expect(r.status).toBe(201);
  return r.body as { photos: { id: number; kind: string; colour_id: number | null }[] };
}
const home = async () => (await store().get('/api/v1/store/home')).body;

describe('category blurb', () => {
  it('is saved from the dashboard, shown in the store config and home, and cleared when empty', async () => {
    const p = await makeProduct({ category: 'Jackets' });
    const r = await owner.patch(`/categories/${p.categoryId}`, { blurb: '  Down, leather and wool.  ' });
    expect(r.status).toBe(200);
    expect(r.body.blurb).toBe('Down, leather and wool.');
    expect((await owner.get('/categories')).body.items[0].blurb).toBe('Down, leather and wool.');
    const cfg = (await store().get('/api/v1/store/config')).body;
    expect(cfg.categories.find((c: { slug: string }) => c.slug === 'jackets').blurb).toBe('Down, leather and wool.');
    expect((await home()).categories[0].blurb).toBe('Down, leather and wool.');
    await owner.patch(`/categories/${p.categoryId}`, { blurb: '' }).expect(200);
    expect((await owner.get('/categories')).body.items[0].blurb).toBeNull();
    expect((await owner.patch(`/categories/${p.categoryId}`, { blurb: 'x'.repeat(201) })).status).toBe(400);
  });
});

describe('lifestyle photos', () => {
  it('upload as lifestyle or switch a photo; the store shows the kind on the product, on cards and in the lookbook', async () => {
    const p = await makeProduct({ colours: ['Black', 'Navy'] });
    await addPhotos(p.productId, { colourId: p.colours[0]!.id, count: 2 });
    const withLife = await addPhotos(p.productId, { kind: 'lifestyle', colourId: p.colours[1]!.id });
    const life = withLife.photos.find((x) => x.kind === 'lifestyle')!;
    expect(withLife.photos.filter((x) => x.kind === 'product')).toHaveLength(2);

    const prod = (await store().get(`/api/v1/products/${p.slug}`)).body;
    expect(prod.photos.map((x: { kind: string }) => x.kind).sort()).toEqual(['lifestyle', 'product', 'product']);
    // the card's second photo is the lifestyle one, even though a second product shot exists
    const card = (await store().get('/api/v1/products')).body.items[0];
    expect(card.hoverIsLifestyle).toBe(true);
    expect(card.hoverImage.small).toContain(prod.photos.find((x: { kind: string }) => x.kind === 'lifestyle').urls.small.split('-400')[0].split('/').pop());
    expect((await home()).lookbook.map((l: { product: { slug: string } }) => l.product.slug)).toEqual([p.slug]);

    // marked back as a product shot: the card falls back to the next photo of the same colour
    const r = await owner.patch(`/products/${p.productId}/photos/${life.id}`, { kind: 'product' });
    expect(r.status).toBe(200);
    expect(r.body.photos.every((x: { kind: string }) => x.kind === 'product')).toBe(true);
    const card2 = (await store().get('/api/v1/products')).body.items[0];
    expect(card2.hoverIsLifestyle).toBe(false);
    expect(card2.hoverImage).not.toBeNull();
    expect((await home()).lookbook).toEqual([]);
    expect((await owner.patch(`/products/${p.productId}/photos/${life.id}`, { kind: 'poster' })).status).toBe(400);
  });
});

describe('product cards', () => {
  it('carry colour dots, the colour count and quick-add sizes from stock', async () => {
    const colours = ['Black', 'White', 'Navy', 'Sand', 'Olive', 'Grey', 'Brown'];
    const p = await makeProduct({ colours, stock: 3 });
    // the first colour's M is sold out
    const m = p.sizes.find((s) => s.label === 'M')!;
    await db.updateTable('stock').set({ on_hand: 0 }).where('product_id', '=', p.productId).where('colour_id', '=', p.colours[0]!.id).where('size_id', '=', m.id).execute();
    cache.clear();
    const card = (await store().get('/api/v1/products')).body.items[0];
    expect(card.colours).toHaveLength(6);
    expect(card.colourCount).toBe(7);
    expect(card.colours[0]).toEqual({ name: 'Black', hex: '#D8C9B0' });
    expect(card.quick).toEqual({
      colourId: p.colours[0]!.id,
      colour: 'Black',
      image: null, // no photos yet (audit P2.14: the colour's photo travels with quick add)
      sizes: p.sizes.map((s) => ({ id: s.id, label: s.label, inStock: s.id !== m.id })),
    });
  });

  it('a sold-out piece has no quick add', async () => {
    await makeProduct({ stock: 0 });
    const card = (await store().get('/api/v1/products')).body.items[0];
    expect(card.soldOut).toBe(true);
    expect(card.quick).toBeNull();
  });

  it('related pieces on the product page carry their category and put pieces in stock first', async () => {
    const a = await makeProduct({ category: 'Jackets' });
    await makeProduct({ category: 'Jackets', stock: 0, title: 'Sold Out Jacket' });
    await makeProduct({ category: 'Jackets', title: 'In Stock Jacket' });
    const related = (await store().get(`/api/v1/products/${a.slug}`)).body.related;
    expect(related.map((r: { title: string }) => r.title)).toEqual(['In Stock Jacket', 'Sold Out Jacket']);
    expect(related[0].category).toBe('Jackets');
  });
});

describe('in-stock filter', () => {
  it('?inStock=1 leaves out sold-out pieces', async () => {
    await makeProduct({ title: 'Has Stock' });
    await makeProduct({ title: 'No Stock', stock: 0 });
    const all = (await store().get('/api/v1/products')).body.items.map((c: { title: string }) => c.title);
    expect(all.sort()).toEqual(['Has Stock', 'No Stock']);
    const some = (await store().get('/api/v1/products?inStock=1')).body.items.map((c: { title: string }) => c.title);
    expect(some).toEqual(['Has Stock']);
  });
});

describe('home page sections', () => {
  it('pick themselves automatically, then follow the dashboard; a partial save keeps the rest', async () => {
    const feat = await makeProduct({ category: 'Jackets', colours: ['Black', 'Blue'] });
    await db.updateTable('products').set({ is_featured: 1 }).where('id', '=', feat.productId).execute();
    await addPhotos(feat.productId, { kind: 'lifestyle', colourId: feat.colours[1]!.id });
    const other = await makeProduct({ category: 'Jackets', title: 'Wool Coat' });
    // the Spotlight needs four pieces in stock to show (audit P6.7)
    await makeProduct({ category: 'Jackets', title: 'Bomber' });
    await makeProduct({ category: 'Jackets', title: 'Parka' });
    await db.updateTable('categories').set({ image_key: 'categories/x' }).where('id', '=', feat.categoryId).execute();
    cache.clear();

    // automatic: the piece worn by a model and in stock in two sizes, shown in that photo's colour
    let h = await home();
    expect(h.pieceOfWeek.product.slug).toBe(feat.slug);
    expect(h.pieceOfWeek.colourId).toBe(feat.colours[1]!.id);
    expect(h.pieceOfWeek.product.sizes.length).toBeGreaterThan(0);
    expect(h.spotlight.category.slug).toBe('jackets');
    expect(h.spotlight.items.length).toBe(4);

    // chosen in the dashboard
    const week = (await owner.get('/home-sections')).body.pieceOfWeek;
    let r = await owner.patch('/home-sections', { pieceOfWeek: { ...week, mode: 'chosen', productId: other.productId, colourId: null } });
    expect(r.status).toBe(200);
    expect(r.body.pieceOfWeek.product).toMatchObject({ id: other.productId, title: 'Wool Coat', status: 'published' });
    r = await owner.patch('/home-sections', { spotlight: { categoryId: feat.categoryId, productIds: [other.productId] } });
    // saving the spotlight alone leaves the piece of the week as it was
    expect(r.body.pieceOfWeek.product.id).toBe(other.productId);
    r = await owner.patch('/home-sections', { heroVideo: false });
    expect(r.body).toMatchObject({ heroVideo: false, pieceOfWeek: { mode: 'chosen', product: { id: other.productId } }, spotlight: { categoryId: feat.categoryId } });
    h = await home();
    expect(h.heroVideo).toBe(false);
    expect(h.pieceOfWeek.product.slug).toBe('wool-coat');
    // chosen pieces come first, the rest are filled from the category
    expect(h.spotlight.items.map((c: { slug: string }) => c.slug).slice(0, 2)).toEqual(['wool-coat', feat.slug]);
    expect(h.spotlight.items).toHaveLength(4);
    // back to automatic
    await owner.patch('/home-sections', { pieceOfWeek: { mode: 'auto' }, spotlight: { categoryId: null } }).expect(200);
    expect((await home()).pieceOfWeek.product.slug).toBe(feat.slug);
  });

  it('refuses a colour of another product and unknown products or categories', async () => {
    const a = await makeProduct();
    const b = await makeProduct();
    expect((await owner.patch('/home-sections', { pieceOfWeek: { mode: 'chosen', productId: a.productId, colourId: b.colours[0]!.id } })).status).toBe(422);
    expect((await owner.patch('/home-sections', { pieceOfWeek: { mode: 'chosen', productId: 999999, colourId: null } })).status).toBe(404);
    expect((await owner.patch('/home-sections', { spotlight: { categoryId: 999999, productIds: [] } })).status).toBe(404);
    expect((await owner.patch('/home-sections', { spotlight: { categoryId: a.categoryId, productIds: [1, 2, 3, 4, 5] } })).status).toBe(400);
  });

  it('content editors may change them; staff without content edit may not', async () => {
    await createStaff('editor@adlouni.test', { content: 'edit' });
    await createStaff('viewer@adlouni.test', { content: 'view' });
    const editor = await login('editor@adlouni.test', 'Staff-Password-1');
    const viewer = await login('viewer@adlouni.test', 'Staff-Password-1');
    expect((await editor.patch('/home-sections', { heroVideo: false })).status).toBe(200);
    expect((await viewer.get('/home-sections')).status).toBe(200);
    expect((await viewer.patch('/home-sections', { heroVideo: true })).status).toBe(403);
    // the rest of the settings stay the owner's
    expect((await editor.get('/settings')).status).toBe(403);
  });
});

describe('branches', () => {
  it('are set in the owner settings and shown in the store config', async () => {
    expect((await store().get('/api/v1/store/config')).body.branches).toEqual([]);
    const branches = [{ name: 'Saida, main shop', address: 'Riad El Solh Street', hours: 'Mon–Sat 9–21', mapUrl: 'https://maps.example.com/x' }];
    expect((await owner.patch('/settings', { branches })).status).toBe(200);
    expect((await store().get('/api/v1/store/config')).body.branches).toEqual(branches);
    expect((await owner.patch('/settings', { branches: [{ name: '', address: 'x' }] })).status).toBe(400);
    expect((await owner.patch('/settings', { branches: [{ name: 'A', address: 'x', mapUrl: 'not a link' }] })).status).toBe(400);
  });
});

describe('About us at /about', () => {
  it('the old info page address redirects, and the sitemap lists /about instead', async () => {
    const r = await store().get('/pages/about-us');
    expect(r.status).toBe(301);
    expect(r.headers.location).toBe('/about');
    const sitemap = (await store().get('/sitemap.xml')).text;
    expect(sitemap).toContain('/about</loc>');
    expect(sitemap).not.toContain('/pages/about-us');
    const page = await store().get('/about').set('Accept-Encoding', 'identity');
    expect(page.status).toBe(200);
    expect(page.text).toContain('<title>About us · ');
  });
});
