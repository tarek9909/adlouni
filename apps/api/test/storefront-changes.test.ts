import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/index.ts';
import { cache, TAGS } from '../src/lib/cache.ts';
import { login, makeArea, makeProduct, newPhone, order, pngBuffer, resetDb, store, type Admin } from './helpers.ts';

/**
 * The client's December changes: the address in parts (Region is the delivery area, then Street,
 * Building, Floor and Reference point), lifestyle banners on the home page, the About us page in
 * the menu, a phone number in the footer, and the all-products page (/shop) removed.
 */
let owner: Admin;
beforeEach(async () => {
  await resetDb();
  owner = await login();
});

const line = (p: Awaited<ReturnType<typeof makeProduct>>) => ({ productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 1 });
const PARTS = { street: 'Riad El Solh Street', building: 'Bizri Bldg', floor: '3', referencePoint: 'Near the Hammoud hospital' };

describe('address in parts at checkout', () => {
  it('stores each part, the joined line, and the saved address', async () => {
    const p = await makeProduct({ stock: 5 });
    const areaId = await makeArea('Saida', 300);
    const r = await order({ phone: newPhone(), areaId, items: [line(p)], address: undefined, ...PARTS });
    expect(r.status).toBe(201);
    const o = await db.selectFrom('orders').selectAll().executeTakeFirstOrThrow();
    expect(o).toMatchObject({ street: PARTS.street, building: PARTS.building, floor: '3', reference_point: PARTS.referencePoint, area_id: areaId, delivery_fee_cents: 300 });
    expect(o.address).toBe('Riad El Solh Street, Bizri Bldg, Floor 3, Near the Hammoud hospital');
    const saved = await db.selectFrom('customer_addresses').selectAll().executeTakeFirstOrThrow();
    expect(saved).toMatchObject({ address: o.address, street: PARTS.street, reference_point: PARTS.referencePoint });
    // the dashboard order and the WhatsApp message read the parts and the joined line
    const detail = await owner.get(`/orders/${o.id}`);
    expect(detail.body).toMatchObject({ street: PARTS.street, building: PARTS.building, floor: '3', reference_point: PARTS.referencePoint, area_name: 'Saida' });
    expect((await owner.get(`/orders/${o.id}/whatsapp`)).body.message).toContain('Bizri Bldg, Floor 3, Near the Hammoud hospital');
    const slips = await owner.get(`/orders/slips/print?ids=${o.id}`);
    expect(slips.body.slips[0]).toMatchObject({ street: PARTS.street, reference_point: PARTS.referencePoint, area: 'Saida' });
  });

  it('every part is required, each with its own message', async () => {
    const p = await makeProduct({ stock: 5 });
    const areaId = await makeArea();
    const missingRef = await order({ phone: newPhone(), areaId, items: [line(p)], address: undefined, ...PARTS, referencePoint: ' ' });
    expect(missingRef.status).toBe(400);
    expect(missingRef.body.error.details).toEqual([expect.objectContaining({ path: 'referencePoint', message: 'Enter a reference point.' })]);
    const none = await order({ phone: newPhone(), areaId, items: [line(p)], address: undefined });
    expect(none.status).toBe(400);
    expect(none.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual(['building', 'floor', 'referencePoint', 'street']);
    expect(await db.selectFrom('orders').select('id').execute()).toHaveLength(0);
  });

  it('a store page opened before the change can still order with the single address', async () => {
    const p = await makeProduct({ stock: 5 });
    const areaId = await makeArea();
    const r = await order({ phone: newPhone(), areaId, items: [line(p)], address: 'Old street 1, building 2' });
    expect(r.status).toBe(201);
    const o = await db.selectFrom('orders').selectAll().executeTakeFirstOrThrow();
    expect(o).toMatchObject({ address: 'Old street 1, building 2', street: null, building: null, floor: null, reference_point: null });
  });

  it('staff edit the parts; a free-text address clears them', async () => {
    const p = await makeProduct({ stock: 5 });
    const areaId = await makeArea();
    await order({ phone: newPhone(), areaId, items: [line(p)], address: 'Old street 1, building 2' });
    const { id } = await db.selectFrom('orders').select('id').executeTakeFirstOrThrow();
    const r = await owner.patch(`/orders/${id}`, { ...PARTS, floor: 'Ground' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ street: PARTS.street, floor: 'Ground', address: 'Riad El Solh Street, Bizri Bldg, Floor Ground, Near the Hammoud hospital' });
    // a bare landmark reads as "near ..."
    const bare = await owner.patch(`/orders/${id}`, { ...PARTS, referencePoint: 'Saida Castle' });
    expect(bare.body.address).toBe('Riad El Solh Street, Bizri Bldg, Floor 3, near Saida Castle');
    // half the parts is refused, not half-saved
    const half = await owner.patch(`/orders/${id}`, { street: 'Only a street' });
    expect(half.status).toBe(400);
    expect((await owner.get(`/orders/${id}`)).body.street).toBe(PARTS.street);
    const free = await owner.patch(`/orders/${id}`, { address: 'Call the customer for directions' });
    expect(free.body).toMatchObject({ address: 'Call the customer for directions', street: null, reference_point: null });
  });
});

describe('home page banners', () => {
  const upload = (title: string, placement?: 'carousel' | 'banner') => {
    const r = owner.agent.post('/api/v1/admin/home-slides').set('X-Requested-With', 'adlouni-admin').field('title', title);
    if (placement) r.field('placement', placement);
    return pngBuffer(1600, 900).then((img) => r.attach('image', img, 'photo.png'));
  };

  it('banners are kept apart from the carousel and ordered on their own', async () => {
    const slide = (await upload('Winter edit')).body;
    const b1 = (await upload('Father and son', 'banner')).body;
    const b2 = (await upload('Sunday family lunch', 'banner')).body;
    expect([slide.placement, b1.placement, b2.placement]).toEqual(['carousel', 'banner', 'banner']);
    let home = (await store().get('/api/v1/store/home')).body;
    expect(home.slides.map((s: { title: string }) => s.title)).toEqual(['Winter edit']);
    expect(home.banners.map((s: { title: string }) => s.title)).toEqual(['Father and son', 'Sunday family lunch']);
    expect(home.banners[0].image.large).toMatch(/-1600\.webp$/);
    // reorder the banners only: the carousel list is not part of it
    await owner.put('/home-slides/order', { ids: [b2.id, b1.id], placement: 'banner' }).expect(204);
    home = (await store().get('/api/v1/store/home')).body;
    expect(home.banners.map((s: { title: string }) => s.title)).toEqual(['Sunday family lunch', 'Father and son']);
    // a banner missing from the list is refused
    expect((await owner.put('/home-slides/order', { ids: [b2.id], placement: 'banner' })).status).not.toBe(204);
    // no banner video uploaded yet: the first photo preload is the carousel slide, never a banner
    let page = await store().get('/').set('Accept-Encoding', 'identity');
    expect(page.text).toContain(slide.image_key);
    expect(page.text).not.toContain(b1.image_key);
    // with a video and its still image, the still is preloaded instead
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(64)]);
    await owner.agent.put('/api/v1/admin/home-sections/media/heroVideo').set('X-Requested-With', 'adlouni-admin').attach('file', mp4, 'film.mp4').expect(200);
    const set = await owner.agent.put('/api/v1/admin/home-sections/media/heroPoster').set('X-Requested-With', 'adlouni-admin').attach('file', await pngBuffer(), 'still.png').expect(200);
    const posterKey = set.body.hero.poster.key as string;
    const preload = (html: string) => /<link rel="preload" as="image"[^>]*>/.exec(html)?.[0] ?? '';
    page = await store().get('/').set('Accept-Encoding', 'identity');
    expect(preload(page.text)).toContain(posterKey);
    expect(page.text).not.toContain(slide.image_key);
    // with it off, the carousel slide again
    await owner.patch('/home-sections', { heroVideo: false }).expect(200);
    page = await store().get('/').set('Accept-Encoding', 'identity');
    expect(preload(page.text)).toContain(slide.image_key);
    expect(preload(page.text)).not.toContain(posterKey);
  });
});

describe('menu, footer and removed pages', () => {
  it('the store config lists existing pages (About us included) and the phone number', async () => {
    await owner.patch('/settings', { store: { ...(await owner.get('/settings')).body.store, phone: '+961 7 123 456' } }).expect(200);
    const cfg = (await store().get('/api/v1/store/config')).body;
    expect(cfg.store.phone).toBe('+961 7 123 456');
    expect(cfg.pages.map((p: { slug: string }) => p.slug)).toContain('about-us');
    expect((await store().get('/api/v1/pages/about-us')).body.title).toBe('About us');
    // deleting a page takes its link away straight after (the config cache is dropped)
    const about = (await owner.get('/pages')).body.items.find((p: { slug: string }) => p.slug === 'about-us');
    await owner.del(`/pages/${about.id}`).expect(204);
    expect((await store().get('/api/v1/store/config')).body.pages.map((p: { slug: string }) => p.slug)).not.toContain('about-us');
  });

  it('settings saved before the phone field existed still load with their values', async () => {
    const old = JSON.stringify({ name: 'Adlouni Saida', contactEmail: 'a@b.c', whatsappNumber: '96170000000', currency: 'USD', timeZone: 'Asia/Beirut', defaultCountryCode: '961' });
    await db.insertInto('settings').values({ key: 'store', value_json: old, updated_by_staff_id: null }).onDuplicateKeyUpdate({ value_json: old }).execute();
    cache.invalidate(TAGS.settings);
    const s = (await owner.get('/settings')).body.store;
    expect(s).toMatchObject({ name: 'Adlouni Saida', whatsappNumber: '96170000000', phone: '' });
  });

  it('/shop sends people to the home page', async () => {
    const r = await store().get('/shop');
    expect(r.status).toBe(301);
    expect(r.headers.location).toBe('/');
  });
});
