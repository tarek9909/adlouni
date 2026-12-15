/**
 * The MCP endpoint, driven the way Claude drives it: a real MCP client connects over HTTP,
 * lists the tools and calls them. Every tool is called at least once (checked at the end).
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../src/db/index.ts';
import { ALL_TOOLS } from '../src/mcp/server.ts';
import { app, login, makeArea, makeProduct, newPhone, order, OWNER, pngBuffer, resetDb } from './helpers.ts';

const TOKEN = process.env.MCP_DEV_TOKEN!;

let server: Server;
let base: string;
const called = new Set<string>();

beforeAll(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(resetDb);

async function connect(token = TOKEN) {
  const client = new Client({ name: 'adlouni-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return client;
}

type Block = { type: string; text?: string; data?: string; mimeType?: string };

/** Calls a tool and returns its JSON, failing the test if the tool reported an error. */
async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const r = await raw(client, name, args);
  if (r.isError) throw new Error(`${name} failed: ${JSON.stringify(r.data)}`);
  return r.data;
}

async function raw(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args });
  called.add(name);
  const content = r.content as Block[];
  const text = content.find((c) => c.type === 'text')?.text;
  return { isError: Boolean(r.isError), data: text ? JSON.parse(text) : null, content };
}

const ownerId = async () => (await db.selectFrom('staff').select('id').where('email', '=', OWNER.email).executeTakeFirstOrThrow()).id;

async function clothing(client: Client) {
  const { sizeSets } = await call(client, 'list_catalog', { include: ['size_sets'] });
  return sizeSets.find((s: { name: string }) => s.name === 'Clothing') as { id: number; sizes: { id: number; label: string }[] };
}

async function placedOrder() {
  const p = await makeProduct({ stock: 10, priceCents: 4000 });
  const areaId = await makeArea();
  const line = { productId: p.productId, colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, qty: 2 };
  const r = await order({ phone: newPhone(), areaId, items: [line] });
  expect(r.status).toBe(201);
  const o = await db.selectFrom('orders').select(['id', 'customer_id']).where('number', '=', r.body.number).executeTakeFirstOrThrow();
  return { p, line, areaId, orderId: o.id, customerId: o.customer_id, number: r.body.number as string };
}

describe('connecting', () => {
  it('refuses a missing or wrong token and anything but POST', async () => {
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } };
    const none = await request(app).post('/mcp').send(init);
    expect(none.status).toBe(401);
    // the challenge also says where to sign in (OAuth discovery for claude.ai)
    expect(none.headers['www-authenticate']).toMatch(/^Bearer error="invalid_token".*resource_metadata="[^"]+\/\.well-known\/oauth-protected-resource\/mcp"$/);
    expect((await request(app).post('/mcp').set('Authorization', 'Bearer not-the-token').send(init)).status).toBe(401);
    await expect(connect('not-the-token')).rejects.toThrow();
    const get = await request(app).get('/mcp').set('Authorization', `Bearer ${TOKEN}`);
    expect(get.status).toBe(405);
  });

  it('a forged bridge header on the admin API gets nowhere', async () => {
    const r = await request(app).get('/api/v1/admin/products').set('x-adlouni-bridge', 'guess');
    expect(r.status).toBe(401);
  });

  it('lists every tool with a schema, a description and safety hints', async () => {
    const client = await connect();
    expect(client.getInstructions()).toMatch(/cents/);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(ALL_TOOLS.map((t) => t.name).sort());
    expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length);
    for (const t of tools) {
      expect(t.inputSchema.type, t.name).toBe('object');
      expect(t.description!.length, t.name).toBeGreaterThan(60);
      expect(t.annotations?.openWorldHint, t.name).toBe(false);
    }
    const hint = (name: string) => tools.find((t) => t.name === name)!.annotations!;
    expect(hint('find_products')).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(hint('create_product')).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(hint('delete_item')).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    // required fields reach the client, so Claude knows what it must ask for
    expect(tools.find((t) => t.name === 'create_product')!.inputSchema.required).toEqual(expect.arrayContaining(['title', 'categoryId', 'sizeSetId', 'priceCents']));
    await client.close();
  });
});

describe('the chat flow: new product with photos', () => {
  it('creates a draft, takes photos through an upload link, shows them to Claude and publishes', async () => {
    const client = await connect();
    const me = await call(client, 'get_overview');
    expect(me.staff).toMatchObject({ email: OWNER.email, role: 'owner' });
    expect(me.settings.store.currency).toBe('USD');

    const category = await call(client, 'save_category', { name: 'Shirts' });
    const set = await clothing(client);
    const product = await call(client, 'create_product', {
      title: 'Linen Overshirt',
      description: 'A relaxed-fit overshirt in 100% linen with two chest pockets.',
      categoryId: category.id,
      sizeSetId: set.id,
      priceCents: 4500,
      colours: [
        { name: 'Beige', hex: '#D8C9B0' },
        { name: 'Navy', hex: '#1F2A44' },
      ],
      stockPerVariant: 5,
    });
    expect(product).toMatchObject({ title: 'Linen Overshirt', status: 'draft', price_cents: 4500 });
    expect(product.sizes).toHaveLength(set.sizes.length); // every size of the set when none are named
    expect(product.stock).toHaveLength(set.sizes.length * 2);
    expect(product.stock.every((s: { on_hand: number }) => s.on_hand === 5)).toBe(true);
    expect(product).not.toHaveProperty('search_text');

    const link = await call(client, 'create_photo_upload_link', { productId: product.id });
    expect(link.url.startsWith(`${base}/upload/`)).toBe(true);
    expect(link.validMinutes).toBe(15);
    const path = new URL(link.url).pathname;

    const form = await request(app).get(path);
    expect(form.status).toBe(200);
    expect(form.text).toContain('Add photos to Linen Overshirt');
    expect(form.text).toContain('enctype="multipart/form-data"');
    expect(form.text).not.toContain('<script');

    const up = await request(app).post(path).attach('files', await pngBuffer(900, 1200), 'front.png').attach('files', await pngBuffer(900, 1200), 'back.png');
    expect(up.status).toBe(201);
    expect(up.text).toContain('2 photos added');

    const seen = await raw(client, 'get_product', { productId: product.id, showPhotos: true });
    expect(seen.isError).toBe(false);
    expect(seen.data.photos).toHaveLength(2);
    const images = seen.content.filter((c) => c.type === 'image');
    expect(images).toHaveLength(2);
    for (const img of images) {
      expect(img.mimeType).toBe('image/webp');
      expect(Buffer.from(img.data!, 'base64').subarray(0, 4).toString()).toBe('RIFF'); // a real WebP file
    }
    expect(seen.content.filter((c) => c.type === 'text').map((c) => c.text).join(' ')).toMatch(/\(cover\)/);

    const [first, second] = seen.data.photos;
    const beige = product.colours.find((c: { name: string }) => c.name === 'Beige');
    const navy = product.colours.find((c: { name: string }) => c.name === 'Navy');
    await call(client, 'update_product_photo', { productId: product.id, photoId: first.id, colourId: beige.id });
    const covered = await call(client, 'update_product_photo', { productId: product.id, photoId: second.id, makeCover: true, colourId: navy.id });
    expect(covered.photos.find((p: { id: number }) => p.id === second.id)).toMatchObject({ is_cover: true, colour_id: navy.id });
    const reordered = await call(client, 'reorder_items', { kind: 'product_photos', parentId: product.id, ids: [second.id, first.id] });
    expect(reordered.photos[0].id).toBe(second.id);

    const live = await call(client, 'update_product', { productId: product.id, status: 'published', isFeatured: true });
    expect(live).toMatchObject({ status: 'published', is_featured: true, description: product.description });
    expect((await request(app).get('/api/v1/products/linen-overshirt')).status).toBe(200); // customers can see it

    // everything above is in the activity log as the assistant, on behalf of the staff member
    const log = await db.selectFrom('activity_log').select(['actor_type', 'actor_staff_id', 'on_behalf_of_staff_id', 'action']).where('entity', '=', 'product').where('entity_id', '=', product.id).execute();
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(['create', 'stock', 'add_photos', 'update']));
    const owner = await ownerId();
    for (const l of log) expect(l).toMatchObject({ actor_type: 'assistant', actor_staff_id: null, on_behalf_of_staff_id: owner });
    const activity = await call(client, 'list_activity', { entity: 'product', entityId: product.id });
    expect(activity.items[0].actor_type).toBe('assistant');
    await client.close();
  });

  it('refuses a changed link, an expired link and a file that is not a photo', async () => {
    const client = await connect();
    const p = await makeProduct({ title: 'Wool Coat' });
    const { url } = await call(client, 'create_photo_upload_link', { productId: p.productId });
    const path = new URL(url).pathname;

    const tampered = path.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    expect((await request(app).get(tampered)).status).toBe(410);
    expect((await request(app).post(tampered).attach('files', await pngBuffer(), 'a.png')).status).toBe(410);
    expect((await request(app).get('/upload/not-a-link')).status).toBe(410);

    const notPhoto = await request(app).post(path).attach('files', Buffer.from('hello'), 'notes.txt');
    expect(notPhoto.status).toBe(400);
    expect(notPhoto.text).toContain('not an image we can read');
    expect((await request(app).post(path)).status).toBe(422);
    expect(await db.selectFrom('photos').select('id').where('product_id', '=', p.productId).execute()).toHaveLength(0);

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 16 * 60_000);
      const late = await request(app).get(path);
      expect(late.status).toBe(410);
      expect(late.text).toContain('expired');
    } finally {
      vi.useRealTimers();
    }
    await client.close();
  });

  it('adds photos from a folder on the server computer (local testing)', async () => {
    const client = await connect();
    const p = await makeProduct({ title: 'Denim Jacket' });
    const dir = mkdtempSync(join(tmpdir(), 'adlouni-mcp-'));
    writeFileSync(join(dir, '2-back.png'), await pngBuffer());
    writeFileSync(join(dir, '1-front.png'), await pngBuffer());
    writeFileSync(join(dir, 'notes.txt'), 'not a photo');
    const added = await call(client, 'add_product_photos', { productId: p.productId, paths: [dir], colourId: p.colours[0]!.id });
    expect(added.added).toBe(2); // the text file is skipped
    expect(added.product.photos).toHaveLength(2);
    expect(added.product.photos[0]).toMatchObject({ is_cover: true, colour_id: p.colours[0]!.id });

    expect((await raw(client, 'add_product_photos', { productId: p.productId, paths: [join(dir, 'missing')] })).data.error.code).toBe('path_not_found');
    const bad = await raw(client, 'add_product_photos', { productId: p.productId, paths: [join(dir, 'notes.txt')] });
    expect(bad.data.error.message).toContain('not an image we can read');

    const removed = await call(client, 'delete_item', { kind: 'product_photo', productId: p.productId, id: added.product.photos[0].id });
    expect(removed.photos).toHaveLength(1);
    await client.close();
  });
});

describe('the store rules still apply', () => {
  it('returns what the store refused, in words Claude can act on', async () => {
    const client = await connect();
    const set = await clothing(client);
    const category = await call(client, 'save_category', { name: 'Coats' });

    const noPrice = await raw(client, 'create_product', { title: 'Free coat', categoryId: category.id, sizeSetId: set.id, priceCents: 0 });
    expect(noPrice.isError).toBe(true);
    expect(noPrice.data.error.code).toBe('validation_failed');
    expect(noPrice.data.error.details[0].path).toBe('priceCents');

    const p = await makeProduct({ stock: 3 });
    const wrongVariant = await raw(client, 'set_stock', { productId: p.productId, items: [{ colourId: 999999, sizeId: p.sizes[0]!.id, set: 4 }] });
    expect(wrongVariant.data.error.code).toBe('bad_variant');
    expect((await raw(client, 'get_product', { productId: 999999 })).data.error.code).toBe('not_found');
    expect((await raw(client, 'update_product', { productId: p.productId })).data.error.code).toBe('nothing_to_change');

    // a call the tool's own schema rejects never reaches the store
    const badArgs = await client.callTool({ name: 'set_stock', arguments: { productId: 'abc', items: [] } }).catch((e: Error) => ({ isError: true, content: [{ type: 'text', text: e.message }] }));
    expect(badArgs.isError).toBe(true);
    await client.close();
  });

  it('follows the permissions of the staff account behind the token', async () => {
    const owner = await ownerId();
    const p = await makeProduct({ title: 'Plain Tee' });
    await db.updateTable('staff').set({ role: 'staff' }).where('id', '=', owner).execute();
    await db.insertInto('staff_permissions').values([{ staff_id: owner, area: 'assistant', level: 'view' }, { staff_id: owner, area: 'products', level: 'view' }]).execute();

    const client = await connect();
    expect((await call(client, 'get_overview')).staff).toMatchObject({ role: 'staff', permissions: { assistant: 'view', products: 'view' } });
    expect((await call(client, 'find_products', { q: 'plain' })).items).toHaveLength(1);
    expect((await raw(client, 'update_product', { productId: p.productId, priceCents: 100 })).data.error.code).toBe('forbidden_area');
    expect((await raw(client, 'create_photo_upload_link', { productId: p.productId })).data.error.code).toBe('forbidden_area');
    expect((await raw(client, 'find_orders')).data.error.code).toBe('forbidden_area');
    expect((await raw(client, 'update_settings', { topBarText: 'x' })).data.error.code).toBe('forbidden_area');
    expect((await db.selectFrom('products').select('price_cents').where('id', '=', p.productId).executeTakeFirstOrThrow()).price_cents).toBe(4000);
    await client.close();

    // without the assistant permission, or once switched off, the account cannot connect at all
    await db.deleteFrom('staff_permissions').where('staff_id', '=', owner).where('area', '=', 'assistant').execute();
    await expect(connect()).rejects.toThrow();
    await db.updateTable('staff').set({ role: 'owner', is_active: 0 }).where('id', '=', owner).execute();
    await expect(connect()).rejects.toThrow();
  });
});

describe('every area of the dashboard', () => {
  it('catalogue: categories, size sets, size charts, delivery areas and their order', async () => {
    const client = await connect();
    const a = await call(client, 'save_category', { name: 'Hoodies' });
    const b = await call(client, 'save_category', { name: 'Zip hoodies', parentId: a.id });
    expect(b.parent_id).toBe(a.id);
    expect((await call(client, 'save_category', { id: b.id, isVisible: false })).is_visible).toBeFalsy();
    await call(client, 'reorder_items', { kind: 'categories', ids: [b.id, a.id] });

    const shoes = await call(client, 'save_size_set', { name: 'Shoes', sizes: ['38', '39'] });
    const more = await call(client, 'save_size_set', { id: shoes.id, name: 'Shoe sizes', addSizes: ['40'], renameSizes: [{ sizeId: shoes.sizes[0].id, label: '38 EU' }] });
    expect(more.name).toBe('Shoe sizes');
    expect(more.sizes.map((s: { label: string }) => s.label)).toEqual(['38 EU', '39', '40']);
    const flipped = await call(client, 'reorder_items', { kind: 'sizes', parentId: shoes.id, ids: more.sizes.map((s: { id: number }) => s.id).reverse() });
    expect(flipped.sizes[0].label).toBe('40');
    expect((await raw(client, 'reorder_items', { kind: 'sizes', ids: [1] })).data.error.code).toBe('parent_required');

    const chart = await call(client, 'save_size_chart', { name: 'Hoodies', table: { columns: ['Chest cm'], rows: [{ size: 'M', values: ['104'] }] } });
    expect((await call(client, 'save_size_chart', { id: chart.id, notes: 'Measured flat' })).notes).toBe('Measured flat');

    const area = await call(client, 'save_delivery_area', { name: 'Beirut', feeCents: 400 });
    const tripoli = await call(client, 'save_delivery_area', { name: 'Tripoli', feeCents: 600 });
    expect((await call(client, 'save_delivery_area', { id: area.id, feeCents: 500 })).fee_cents).toBe(500);
    await call(client, 'reorder_items', { kind: 'delivery_areas', ids: [tripoli.id, area.id] });

    const all = await call(client, 'list_catalog');
    expect(all.categories.map((c: { name: string }) => c.name)).toEqual(['Zip hoodies', 'Hoodies']);
    expect(all.sizeCharts.find((c: { id: number }) => c.id === chart.id)).toMatchObject({ name: 'Hoodies', notes: 'Measured flat' });
    expect(all.deliveryAreas.map((d: { name: string }) => d.name)).toEqual(['Tripoli', 'Beirut']);
    await client.close();
  });

  it('products: search, edit, colours, stock, duplicate and bulk changes', async () => {
    const client = await connect();
    const p = await makeProduct({ title: 'Oversized Hoodie', colours: ['Sand'], sizes: ['S', 'M', 'L'], stock: 2 });
    const found = await call(client, 'find_products', { q: 'oversized', lowStock: true });
    expect(found.items).toHaveLength(1);
    expect(found.items[0]).toMatchObject({ title: 'Oversized Hoodie', stock_available: 6 });

    const withBlack = await call(client, 'edit_product_colours', { productId: p.productId, add: [{ name: 'Black', hex: '#111111' }], update: [{ colourId: p.colours[0]!.id, name: 'Stone' }] });
    expect(withBlack.colours.map((c: { name: string }) => c.name)).toEqual(['Stone', 'Black']);
    const black = withBlack.colours[1];
    const stocked = await call(client, 'set_stock', { productId: p.productId, items: [{ colourId: black.id, sizeId: p.sizes[0]!.id, set: 7 }, { colourId: p.colours[0]!.id, sizeId: p.sizes[0]!.id, add: -1 }] });
    const cell = (colourId: number) => stocked.stock.find((s: { colour_id: number; size_id: number }) => s.colour_id === colourId && s.size_id === p.sizes[0]!.id).on_hand;
    expect([cell(black.id), cell(p.colours[0]!.id)]).toEqual([7, 1]);

    // the store only lets a size go once its stock is 0, and says so when it is not
    const [s, m, l] = p.sizes.map((x) => x.id) as [number, number, number];
    expect((await raw(client, 'update_product', { productId: p.productId, sizeIds: [s, m] })).data.error.code).toBe('stock_exists');
    await call(client, 'set_stock', { productId: p.productId, items: [{ colourId: p.colours[0]!.id, sizeId: l, set: 0 }] });
    const fewer = await call(client, 'update_product', { productId: p.productId, priceCents: 5200, sizeIds: [s, m] });
    expect(fewer.price_cents).toBe(5200);
    expect(fewer.sizes.map((x: { label: string }) => x.label)).toEqual(['S', 'M']);

    const copy = await call(client, 'duplicate_product', { productId: p.productId });
    expect(copy).toMatchObject({ title: 'Oversized Hoodie (copy)', status: 'draft' });
    expect(await call(client, 'bulk_update_products', { productIds: [p.productId, copy.id], action: 'hide' })).toEqual({ updated: 2 });
    expect((await call(client, 'find_products', { status: 'hidden' })).items).toHaveLength(2);

    const gone = await call(client, 'delete_item', { kind: 'product_colour', productId: copy.id, id: copy.colours[0].id });
    expect(gone.colours).toHaveLength(1);
    expect((await raw(client, 'delete_item', { kind: 'product_colour', id: 1 })).data.error.code).toBe('product_required');
    await client.close();
  });

  it('orders and customers: confirm, edit, ship, deliver, return, block', async () => {
    const client = await connect();
    const x = await placedOrder();
    const y = await placedOrder();

    const list = await call(client, 'find_orders', { status: 'new' });
    expect(list.items).toHaveLength(2);
    expect(list.countsByStatus.new).toBe(2);
    expect((await call(client, 'find_orders', { q: x.number })).items[0].id).toBe(x.orderId);

    const both = await call(client, 'change_order_status', { orderIds: [x.orderId, y.orderId], to: 'confirmed' });
    expect(both.results.map((r: { ok: boolean; status: string }) => [r.ok, r.status])).toEqual([[true, 'confirmed'], [true, 'confirmed']]);
    // one order of a batch failing does not stop the rest, and says why
    const mixed = await call(client, 'change_order_status', { orderIds: [x.orderId, 999999], to: 'shipped', courierName: 'Ali' });
    expect(mixed.results[0]).toMatchObject({ ok: true, status: 'shipped' });
    expect(mixed.results[1]).toMatchObject({ ok: false, error: 'not_found' });
    expect((await raw(client, 'change_order_status', { orderIds: [x.orderId], to: 'confirmed' })).data.error.code).toBe('invalid_transition');
    expect((await raw(client, 'change_order_status', { orderIds: [y.orderId], to: 'cancelled' })).data.error.code).toBe('reason_required');

    const edited = await call(client, 'edit_order', { orderId: y.orderId, note: 'Call before delivery', items: [{ ...y.line, qty: 1 }] });
    expect(edited).toMatchObject({ note: 'Call before delivery', subtotal_cents: 4000 });
    expect(edited).not.toHaveProperty('tracking_token');

    const delivered = await call(client, 'change_order_status', { orderIds: [x.orderId], to: 'delivered' });
    expect(delivered.results[0].issuedCodes).toHaveLength(1);

    const detail = await call(client, 'get_order', { orderId: x.orderId, whatsapp: 'shipped', slip: true });
    expect(detail.order.status).toBe('delivered');
    expect(detail.order.history.slice(1).every((h: { actor_type: string }) => h.actor_type === 'assistant')).toBe(true);
    expect(detail.whatsapp.url).toContain('https://wa.me/');
    expect(detail.slip.cashToCollect).toBe('$84.00');
    // a delivered order leaves Delivered only through create_return (audit P1.2)
    expect((await call(client, 'get_order', { orderId: x.orderId })).allowedMoves).toEqual([]);

    // email instead of WhatsApp: refused without an email address, sent once there is one
    expect((await raw(client, 'send_customer_email', { orderId: x.orderId, template: 'shipped' })).data.error.code).toBe('no_email');
    await db.updateTable('customers').set({ email: 'x@example.com' }).where('id', '=', x.customerId).execute();
    expect((await call(client, 'send_customer_email', { orderId: x.orderId, template: 'shipped' })).to).toBe('x@example.com');
    expect((await call(client, 'send_customer_email', { customerId: x.customerId, subject: 'Thank you', text: 'Enjoy your order.' })).subject).toBe('Thank you');
    expect((await call(client, 'send_code_message', { codeId: delivered.results[0].issuedCodes[0].id, channel: 'email' })).to).toBe('x@example.com');

    const ret = await call(client, 'create_return', { orderId: x.orderId, kind: 'return', reason: 'Too small', items: [{ orderItemId: detail.order.items[0].id, qty: 2 }] });
    expect(ret.orderStatus).toBe('returned');

    const customers = await call(client, 'find_customers', { q: 'Maya' });
    expect(customers.items.length).toBeGreaterThanOrEqual(2);
    expect((await call(client, 'find_customers', { customerId: x.customerId })).orders[0].number).toBe(x.number);
    await call(client, 'set_customer_block', { customerId: x.customerId, blocked: true, reason: 'Refuses orders' });
    expect((await call(client, 'find_customers', { filter: 'blocked' })).items).toHaveLength(1);
    await call(client, 'set_customer_block', { customerId: x.customerId, blocked: false });
    expect((await call(client, 'find_customers', { filter: 'blocked' })).items).toHaveLength(0);
    await client.close();
  });

  it('marketing: promotions, promo codes, loyalty rules and campaigns', async () => {
    const client = await connect();
    const x = await placedOrder();
    await call(client, 'change_order_status', { orderIds: [x.orderId], to: 'confirmed' });
    await call(client, 'change_order_status', { orderIds: [x.orderId], to: 'shipped' });
    await call(client, 'change_order_status', { orderIds: [x.orderId], to: 'delivered' });

    const promo = { name: 'Weekend 20%', kind: 'percent', value: 20, target: 'products', productIds: [x.p.productId], startsAt: new Date(Date.now() - 60_000).toISOString() };
    const preview = await call(client, 'save_promotion', { ...promo, dryRun: true });
    expect(preview).toMatchObject({ productCount: 1, example: { priceCents: 3200, originalPriceCents: 4000 } });
    expect((await call(client, 'list_promotions')).items).toHaveLength(0); // the dry run saved nothing
    const saved = await call(client, 'save_promotion', promo);
    expect(saved).toMatchObject({ name: 'Weekend 20%', status: 'running' });
    expect((await call(client, 'save_promotion', { id: saved.id, value: 30, dryRun: true })).example.priceCents).toBe(2800);
    expect((await call(client, 'save_promotion', { id: saved.id, value: 25 })).value).toBe(25);
    expect((await raw(client, 'save_promotion', { ...promo, value: 150 })).data.error.code).toBe('bad_value');
    expect((await call(client, 'set_promotion_state', { promotionId: saved.id, action: 'pause' })).status).toBe('paused');
    expect((await call(client, 'set_promotion_state', { promotionId: saved.id, action: 'resume' })).status).toBe('running');
    expect((await call(client, 'set_promotion_state', { promotionId: saved.id, action: 'end' })).status).toBe('ended');
    expect((await call(client, 'list_promotions', { promotionId: saved.id })).products).toEqual([{ id: x.p.productId, title: x.p.title }]);

    const one = await call(client, 'create_codes', { code: 'welcome10', kind: 'percent', value: 10, maxUses: 100 });
    expect(one).toMatchObject({ code: 'WELCOME10', source: 'manual', status: 'active' });
    const many = await call(client, 'create_codes', { prefix: 'EID', count: 3, kind: 'fixed', value: 500 });
    expect(many.created).toBe(3);
    expect(many.codes[0]).toMatch(/^EID-[A-Z0-9]{6}$/);
    expect((await raw(client, 'create_codes', { count: 3, kind: 'fixed', value: 500 })).data.error.code).toBe('count_and_prefix');
    expect((await call(client, 'update_code', { codeId: one.id, status: 'disabled' })).status).toBe('disabled');
    expect((await call(client, 'find_codes', { status: 'disabled' })).items.map((c: { code: string }) => c.code)).toEqual(['WELCOME10']);

    const loyaltyCode = (await call(client, 'find_codes', { source: 'loyalty', sent: false })).items[0];
    const message = await call(client, 'send_code_message', { codeId: loyaltyCode.id });
    expect(message.message).toContain(loyaltyCode.code);
    expect((await call(client, 'find_codes', { source: 'loyalty', sent: false })).items).toHaveLength(0);
    expect((await raw(client, 'send_code_message', { codeId: one.id })).data.error.code).toBe('not_personal');

    const before = await call(client, 'list_loyalty');
    const rule = await call(client, 'save_loyalty_rule', { name: 'Fifth order', kind: 'milestone', orderNumber: 5, rewardKind: 'fixed', rewardValue: 1000 });
    const off = await call(client, 'save_loyalty_rule', { id: rule.id, name: 'Fifth order', kind: 'milestone', orderNumber: 5, rewardKind: 'fixed', rewardValue: 1000, isActive: false });
    expect(off.is_active).toBeFalsy();

    const campaign = { name: 'Thank you', filter: { minDeliveredOrders: 1 }, rewardKind: 'free_delivery' };
    expect(await call(client, 'create_campaign', { ...campaign, dryRun: true })).toEqual({ customers: 1 });
    expect((await call(client, 'find_codes', { source: 'campaign' })).items).toHaveLength(0);
    expect((await call(client, 'create_campaign', campaign)).issued_count).toBe(1);
    const after = await call(client, 'list_loyalty');
    expect(after.rules).toHaveLength(before.rules.length + 1);
    expect(after.campaigns).toHaveLength(1);
    await client.close();
  });

  it('content, settings and reports', async () => {
    const client = await connect();
    const dir = mkdtempSync(join(tmpdir(), 'adlouni-mcp-'));
    writeFileSync(join(dir, 'winter.png'), await pngBuffer(1600, 900));

    expect((await raw(client, 'save_home_slide', { title: 'Winter drop' })).data.error.code).toBe('image_required');
    const slide = await call(client, 'save_home_slide', { imagePath: join(dir, 'winter.png'), title: 'Winter drop', text: 'New coats are in', linkUrl: '/c/coats', isActive: false });
    expect(slide).toMatchObject({ title: 'Winter drop', text: 'New coats are in' });
    const second = await call(client, 'save_home_slide', { imagePath: join(dir, 'winter.png'), title: 'Sale' });
    const shown = await call(client, 'save_home_slide', { id: slide.id, isActive: true, text: null });
    expect(shown.text).toBeNull();
    await call(client, 'reorder_items', { kind: 'home_slides', ids: [second.id, slide.id] });

    const page = await call(client, 'save_page', { slug: 'size-help', title: 'Size help', bodyMarkdown: '# Size help' });
    expect((await call(client, 'save_page', { id: page.id, bodyMarkdown: '# Size help\nMeasure a shirt you own.' })).body_markdown).toContain('Measure');
    const content = await call(client, 'list_content');
    expect(content.homeSlides.map((s: { title: string }) => s.title)).toEqual(['Sale', 'Winter drop']);
    expect(content.pages.some((p: { slug: string }) => p.slug === 'size-help')).toBe(true);
    expect((await call(client, 'list_content', { pageId: page.id })).title).toBe('Size help');
    expect(await call(client, 'delete_item', { kind: 'page', id: page.id })).toEqual({ deleted: true });
    expect(await call(client, 'delete_item', { kind: 'home_slide', id: second.id })).toEqual({ deleted: true });
    expect((await call(client, 'list_content')).homeSlides).toHaveLength(1);

    const settings = await call(client, 'update_settings', { topBarText: 'Free delivery over $50', freeDeliveryThresholdCents: 5000, store: { name: 'Adlouni Beirut' }, templates: { shipped: 'On its way, {name}!' } });
    expect(settings).toMatchObject({ topBarText: 'Free delivery over $50', freeDeliveryThresholdCents: 5000 });
    expect(settings.store).toMatchObject({ name: 'Adlouni Beirut', timeZone: 'Asia/Beirut', currency: 'USD' }); // fields that were not sent are kept
    expect(settings.templates.shipped).toBe('On its way, {name}!');
    expect(settings.templates.confirmOrder).toContain('{order}');
    expect((await call(client, 'get_overview')).settings.store.name).toBe('Adlouni Beirut');

    await placedOrder();
    const overview = await call(client, 'get_report', { report: 'overview' });
    expect(overview).toMatchObject({ orders: 1, salesCents: 8000, waitingConfirmation: 1 });
    expect((await call(client, 'get_report', { report: 'by-product' })).rows[0].qty).toBe(2);
    expect((await raw(client, 'get_report', { report: 'sales', from: '2026-02-01', to: '2026-01-01' })).data.error.code).toBe('bad_range');
    await client.close();
  });
});

describe('upload links on a hosted server', () => {
  it('creates a home slide from its picture once, and replaces a slide picture', async () => {
    const client = await connect();
    // a new slide: its fields travel in the link; the slide is made when the picture arrives
    expect((await raw(client, 'create_slide_upload_link', { text: 'no title' })).data.error.code).toBe('title_required');
    const link = await call(client, 'create_slide_upload_link', { title: 'Winter drop', text: 'New coats are in', linkUrl: '/c/coats', isActive: false });
    expect(link.url.startsWith(`${base}/upload/`)).toBe(true);
    const path = new URL(link.url).pathname;
    expect((await request(app).get(path)).text).toContain('Winter drop');
    expect((await request(app).post(path).attach('files', await pngBuffer(1600, 900), 'a.png').attach('files', await pngBuffer(), 'b.png')).status).toBe(400); // one picture only
    const made = await request(app).post(path).attach('files', await pngBuffer(1600, 900), 'hero.png');
    expect(made.status).toBe(201);
    const slides = (await call(client, 'list_content')).homeSlides;
    expect(slides).toHaveLength(1);
    expect(slides[0]).toMatchObject({ title: 'Winter drop', text: 'New coats are in', link_url: '/c/coats', is_active: false });
    // sending the form again (a refresh) does not make a second slide
    expect((await request(app).post(path).attach('files', await pngBuffer(1600, 900), 'hero.png')).status).toBe(410);
    expect((await call(client, 'list_content')).homeSlides).toHaveLength(1);

    // an existing slide: the link only changes its picture
    const oldImage = slides[0].image_key;
    expect((await raw(client, 'create_slide_upload_link', { slideId: slides[0].id, title: 'x' })).data.error.code).toBe('use_save_home_slide');
    expect((await raw(client, 'create_slide_upload_link', { slideId: 999999 })).data.error.code).toBe('not_found');
    const swap = await call(client, 'create_slide_upload_link', { slideId: slides[0].id });
    expect((await request(app).post(new URL(swap.url).pathname).attach('files', await pngBuffer(1600, 900), 'new.png')).status).toBe(200);
    const after = (await call(client, 'list_content')).homeSlides[0];
    expect(after.image_key).not.toBe(oldImage);
    expect(after.title).toBe('Winter drop');
    await client.close();
  });

  it('gives https links with the public host behind a proxy on the same machine', async () => {
    const init = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_slide_upload_link', arguments: { title: 'Proxy check' } } };
    const r = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${TOKEN}`)
      .set('Accept', 'application/json, text/event-stream')
      .set('X-Forwarded-Proto', 'https')
      .set('X-Forwarded-Host', 'adlouni-testing.duckdns.org')
      .send(init);
    expect(r.status).toBe(200);
    const url = JSON.parse(r.body.result.content[0].text).url as string;
    expect(url.startsWith('https://adlouni-testing.duckdns.org/upload/')).toBe(true);
  });

  it('keeps links working after a restart (the key comes from a server secret)', async () => {
    const { uploadLinksSurviveRestart, createUploadLink } = await import('../src/mcp/uploadLinks.ts');
    expect(uploadLinksSurviveRestart).toBe(true);
    const p = await makeProduct({ title: 'Restart Coat' });
    const { token } = createUploadLink({ kind: 'product', productId: p.productId, colourId: null }, await ownerId());
    // a fresh copy of the module is what a restarted server loads
    vi.resetModules();
    const fresh = await import('../src/mcp/uploadLinks.ts');
    expect(fresh.readUploadLink(token)).toMatchObject({ kind: 'product', productId: p.productId });
  });
});

describe('OAuth sign-in (claude.ai)', () => {
  const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
  const pkce = () => {
    const verifier = randomBytes(32).toString('base64url');
    return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
  };
  const hidden = (html: string) => /name="request" value="([^"]+)"/.exec(html)![1]!.replace(/&amp;/g, '&');

  /** register, open the sign-in page, sign in and approve, trade the code: what claude.ai does */
  async function signIn(password = OWNER.password) {
    const reg = await request(app).post('/register').send({ client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
    expect(reg.status).toBe(201);
    const clientId = reg.body.client_id as string;
    const { verifier, challenge } = pkce();
    const auth = await request(app)
      .get('/authorize')
      .query({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', resource: `${base}/mcp` });
    expect(auth.status).toBe(200);
    expect(auth.text).toContain('Connect Claude to Adlouni');
    // the form may go back to claude.ai after sign-in (Chrome checks form-action on the redirect)
    expect(auth.headers['content-security-policy']).toContain("form-action 'self' https://claude.ai");
    const approve = await request(app).post('/oauth/approve').type('form').send({ request: hidden(auth.text), email: OWNER.email, password, decision: 'approve' });
    return { clientId, verifier, approve, sealed: hidden(auth.text) };
  }

  async function tokens(clientId: string, body: Record<string, string>) {
    return request(app).post('/token').type('form').send({ client_id: clientId, ...body });
  }

  it('announces where to sign in, and a 401 points there', async () => {
    const meta = await request(app).get('/.well-known/oauth-protected-resource/mcp');
    expect(meta.status).toBe(200);
    expect(meta.body.authorization_servers).toHaveLength(1);
    const as = await request(app).get('/.well-known/oauth-authorization-server');
    expect(as.body).toMatchObject({ code_challenge_methods_supported: ['S256'] });
    expect(as.body.registration_endpoint).toContain('/register');
    const none = await request(app).post('/mcp').set('Accept', 'application/json, text/event-stream').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(none.status).toBe(401);
    expect(none.headers['www-authenticate']).toContain('resource_metadata="');
  });

  it('signs in, calls tools as that staff member, refreshes, and ends on misuse or revoke', async () => {
    // a wrong password shows the page again with the reason, and gives no code
    const wrong = await signIn('not-the-password');
    expect(wrong.approve.status).toBe(401);
    expect(wrong.approve.text).toContain('Email or password is not correct.');

    const { clientId, verifier, approve } = await signIn();
    expect(approve.status).toBe(302);
    const back = new URL(approve.headers.location!);
    expect(back.origin + back.pathname).toBe(REDIRECT);
    expect(back.searchParams.get('state')).toBe('xyz');
    const code = back.searchParams.get('code')!;

    expect((await tokens(clientId, { grant_type: 'authorization_code', code, code_verifier: 'wrong-verifier-wrong-verifier-wrong-verifier-1', redirect_uri: REDIRECT })).status).toBe(400); // PKCE
    const t = await tokens(clientId, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: REDIRECT });
    expect(t.status).toBe(200);
    expect(t.body).toMatchObject({ token_type: 'bearer', expires_in: 3600 });

    const client = await connect(t.body.access_token);
    const me = await call(client, 'get_overview');
    expect(me.staff.email).toBe(OWNER.email);
    const cat = await call(client, 'save_category', { name: 'Signed in' });
    const log = await db.selectFrom('activity_log').selectAll().where('entity', '=', 'category').where('entity_id', '=', cat.id).executeTakeFirstOrThrow();
    expect(log).toMatchObject({ actor_type: 'assistant', on_behalf_of_staff_id: await ownerId() });
    await client.close();

    // the connection shows in the dashboard with when it was last used
    const owner = await login();
    const list = (await owner.get('/assistant-connections').expect(200)).body.items;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ app: 'Claude', kind: 'oauth', staff: { email: OWNER.email } });
    expect(list[0].lastUsedAt).not.toBeNull();

    // refresh gives a new pair; the old refresh token coming back ends the connection (it leaked)
    const r1 = await tokens(clientId, { grant_type: 'refresh_token', refresh_token: t.body.refresh_token });
    expect(r1.status).toBe(200);
    expect(r1.body.access_token).not.toBe(t.body.access_token);
    expect((await tokens(clientId, { grant_type: 'refresh_token', refresh_token: t.body.refresh_token })).status).toBe(400);
    expect((await request(app).post('/mcp').set('Authorization', `Bearer ${r1.body.access_token}`).set('Accept', 'application/json, text/event-stream').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
    expect((await owner.get('/assistant-connections')).body.items).toHaveLength(0);

    // the code works once; and a new connection can be ended from the dashboard
    expect((await tokens(clientId, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: REDIRECT })).status).toBe(400);
    const again = await signIn();
    const c2 = new URL(again.approve.headers.location!).searchParams.get('code')!;
    const t2 = await tokens(again.clientId, { grant_type: 'authorization_code', code: c2, code_verifier: again.verifier, redirect_uri: REDIRECT });
    const id = (await owner.get('/assistant-connections')).body.items[0].id;
    await owner.post(`/assistant-connections/${id}/revoke`).expect(204);
    expect((await request(app).post('/mcp').set('Authorization', `Bearer ${t2.body.access_token}`).set('Accept', 'application/json, text/event-stream').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).status).toBe(401);
  });

  it('cancelling sends the app back with access_denied, and a tampered page is refused', async () => {
    const reg = await request(app).post('/register').send({ client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' });
    const { challenge } = pkce();
    const auth = await request(app).get('/authorize').query({ response_type: 'code', client_id: reg.body.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 's1' });
    const sealed = hidden(auth.text);
    const cancel = await request(app).post('/oauth/approve').type('form').send({ request: sealed, decision: 'deny' });
    expect(cancel.status).toBe(302);
    expect(new URL(cancel.headers.location!).searchParams.get('error')).toBe('access_denied');
    const tampered = sealed.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    expect((await request(app).post('/oauth/approve').type('form').send({ request: tampered, email: OWNER.email, password: OWNER.password, decision: 'approve' })).status).toBe(400);
  });

  it('lists the server token with its last use, and revoking it shuts it out', async () => {
    const client = await connect();
    await call(client, 'get_overview');
    await client.close();
    const owner = await login();
    const row = (await owner.get('/assistant-connections')).body.items.find((c: { kind: string }) => c.kind === 'server_token');
    expect(row.lastUsedAt).not.toBeNull();
    await owner.post(`/assistant-connections/${row.id}/revoke`).expect(204);
    const r = await request(app).post('/mcp').set('Authorization', `Bearer ${TOKEN}`).set('Accept', 'application/json, text/event-stream').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(r.status).toBe(401);
    expect(r.body.error.message).toContain('revoked');
  });
});

describe('photos from web addresses', () => {
  it('refuses links that point inside the network and reports each one', async () => {
    const client = await connect();
    const p = await makeProduct({ title: 'Linked Coat' });
    const r = await raw(client, 'add_product_photos_from_urls', {
      productId: p.productId,
      urls: ['http://127.0.0.1:4000/media/x.png', 'http://localhost/x.png', 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.5/a.jpg', 'ftp://example.com/a.jpg', 'https://example.com:8443/a.jpg'],
    });
    expect(r.data.error.code).toBe('no_photos');
    expect(r.data.error.message).toContain('not on the public internet');
    expect(r.data.error.message).toContain('Only http and https');
    expect(r.data.error.message).toContain('unusual ports');
    expect(await db.selectFrom('photos').select('id').where('product_id', '=', p.productId).execute()).toHaveLength(0);
    await client.close();
  });

  it('knows which addresses are public', async () => {
    const { isPublicAddress } = await import('../src/lib/fetch-image.ts');
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1']) expect(isPublicAddress(ip), ip).toBe(false);
    for (const ip of ['8.8.8.8', '151.101.1.1', '2606:4700::1111']) expect(isPublicAddress(ip), ip).toBe(true);
  });
});

describe('coverage', () => {
  it('every tool was called by the tests above', () => {
    expect(ALL_TOOLS.map((t) => t.name).filter((n) => !called.has(n))).toEqual([]);
  });
});
