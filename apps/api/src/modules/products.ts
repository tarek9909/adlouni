import { Router } from 'express';
import { sql } from 'kysely';
import multer from 'multer';
import { z } from 'zod';
import { db, isDuplicateKey, mysqlErrno, withTx, type Tx } from '../db/index.ts';
import { actorFrom, logActivity } from '../lib/audit.ts';
import { cache, TAGS } from '../lib/cache.ts';
import { checkIfMatch, setEtag } from '../lib/etag.ts';
import { badRequest, conflict, notFound, parse, patchOf, unprocessable } from '../lib/errors.ts';
import { imageKeys, imageUrls, processImage, type StoredImage } from '../lib/images.ts';
import { storage } from '../lib/storage.ts';
import { decodeCursor, encodeCursor, slugify } from '../lib/util.ts';
import { requireArea } from '../middleware/core.ts';
import { can } from '../types.ts';
import { getSettings } from '../lib/settings.ts';
import { processPhoto } from '../lib/image-queue.ts';
import { checkFullList, positions } from '../lib/sort-order.ts';

const Id = z.coerce.number().int().positive();
const Hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Use a colour like #D8C9B0');

const ProductBody = z.object({
  title: z.string().trim().min(1).max(200),
  slug: z.string().trim().max(220).optional(),
  description: z.string().max(10_000).nullable().optional(),
  fabricCare: z.string().max(5_000).nullable().optional(),
  categoryId: z.number().int().positive(),
  sizeSetId: z.number().int().positive(),
  priceCents: z.number().int().positive().max(10_000_000),
  costCents: z.number().int().min(0).max(10_000_000).nullable().optional(),
  status: z.enum(['draft', 'published', 'hidden']).default('draft'),
  isFeatured: z.boolean().default(false),
  sizeGuideOn: z.boolean().default(false),
  sizeChartId: z.number().int().positive().nullable().optional(),
  sizeIds: z.array(z.number().int().positive()).max(40).default([]),
  /** Starting stock for a product's uncoloured size variants. */
  uncolouredStock: z.array(z.object({ sizeId: z.number().int().positive(), onHand: z.number().int().min(0).max(100000) })).max(40).optional(),
  colours: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(60),
        hex: Hex,
        /** starting stock per size for this colour (create only); sizes left out start at 0 */
        stock: z.array(z.object({ sizeId: z.number().int().positive(), onHand: z.number().int().min(0).max(100000) })).max(40).optional(),
      }),
    )
    .max(30)
    .default([]),
});
const ProductPatch = patchOf(ProductBody.omit({ sizeIds: true, colours: true, uncolouredStock: true }));

/* ------------------------------- helpers -------------------------------- */

/**
 * Two saves at the same moment can both find the same free slug; the unique key refuses the
 * second, which then simply runs again and gets the next one (found by the speed benchmark).
 */
async function withSlugRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (attempt < 3 && isDuplicateKey(e, 'uq_products_slug')) continue;
      throw e;
    }
  }
}

async function uniqueSlug(trx: Tx, wanted: string, exceptId?: number): Promise<string> {
  const base = slugify(wanted);
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? base : `${base}-${i + 1}`;
    let q = trx.selectFrom('products').select('id').where('slug', '=', candidate);
    if (exceptId) q = q.where('id', '!=', exceptId);
    if (await q.executeTakeFirst()) continue;
    // an old address of another product still redirects to it, so it cannot be handed out again
    let h = trx.selectFrom('product_slugs').select('slug').where('slug', '=', candidate);
    if (exceptId) h = h.where('product_id', '!=', exceptId);
    if (!(await h.executeTakeFirst())) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/** Search text = category name + colour names, so search finds "black hoodie" (full-text index). */
async function refreshSearchText(trx: Tx, productId: number): Promise<void> {
  await sql`UPDATE products p
    JOIN categories c ON c.id = p.category_id
    SET p.search_text = LEFT(CONCAT_WS(' ', c.name,
      (SELECT GROUP_CONCAT(co.name SEPARATOR ' ') FROM colours co WHERE co.product_id = p.id)), 500)
    WHERE p.id = ${productId}`.execute(trx);
}

/** Makes sure a stock row exists for every colour x offered size (or one uncoloured row per size). */
async function ensureStockRows(trx: Tx, productId: number): Promise<void> {
  await sql`INSERT IGNORE INTO stock (product_id, colour_id, size_id, on_hand, reserved)
    SELECT c.product_id, c.id, ps.size_id, 0, 0
    FROM colours c JOIN product_sizes ps ON ps.product_id = c.product_id
    WHERE c.product_id = ${productId}`.execute(trx);
  // No-colour rows exist only while the product has no colours (audit P3.3): the first colour added
  // takes them over (see POST /:id/colours). NULL values do not conflict in MySQL's unique key, so
  // guard this insert with NOT EXISTS. All callers hold the product row lock (or are creating a new
  // product), preventing duplicates.
  await sql`INSERT INTO stock (product_id, colour_id, size_id, on_hand, reserved)
    SELECT ps.product_id, NULL, ps.size_id, 0, 0
    FROM product_sizes ps
    WHERE ps.product_id = ${productId}
      AND NOT EXISTS (SELECT 1 FROM colours c WHERE c.product_id = ps.product_id)
      AND NOT EXISTS (SELECT 1 FROM stock s WHERE s.product_id = ps.product_id AND s.colour_id IS NULL AND s.size_id = ps.size_id)`
    .execute(trx);
}

/** Starting stock typed on the new-product page, written into the rows ensureStockRows made. */
async function applyStartingStock(trx: Tx, productId: number, colours: z.infer<typeof ProductBody>['colours'], sizeIds: number[]): Promise<void> {
  const wanted = colours.flatMap((c) => (c.stock ?? []).filter((s) => s.onHand > 0).map((s) => ({ colour: c.name, ...s })));
  if (!wanted.length) return;
  const offered = new Set(sizeIds);
  if (wanted.some((w) => !offered.has(w.sizeId))) throw unprocessable('bad_sizes', 'Stock was entered for a size the product does not offer.');
  const ids = new Map((await trx.selectFrom('colours').select(['id', 'name']).where('product_id', '=', productId).execute()).map((c) => [c.name.toLowerCase(), c.id]));
  for (const w of wanted) {
    await trx.updateTable('stock').set({ on_hand: w.onHand }).where('product_id', '=', productId).where('colour_id', '=', ids.get(w.colour.toLowerCase())!).where('size_id', '=', w.sizeId).execute();
  }
}

/** Starting stock for products without a colour, written into their null-colour size rows. */
async function applyUncolouredStartingStock(trx: Tx, productId: number, stock: z.infer<typeof ProductBody>['uncolouredStock'], sizeIds: number[]): Promise<void> {
  const wanted = stock ?? [];
  if (!wanted.length) return;
  const offered = new Set(sizeIds);
  if (wanted.some((w) => !offered.has(w.sizeId))) throw unprocessable('bad_sizes', 'Stock was entered for a size the product does not offer.');
  for (const w of wanted) {
    if (w.onHand > 0) await trx.updateTable('stock').set({ on_hand: w.onHand }).where('product_id', '=', productId).where('colour_id', 'is', null).where('size_id', '=', w.sizeId).execute();
  }
}

/**
 * Every write to a product's colours, sizes or stock locks the product row first, then its stock
 * rows: one lock order, so two staff editing the same product wait for each other instead of
 * deadlocking (the speed benchmark hit "stock grid save" vs "change sizes"). Orders only lock
 * stock rows, never the product, so checkout is not slowed by this.
 */
async function lockProduct(trx: Tx, id: number): Promise<void> {
  await trx.selectFrom('products').select('id').where('id', '=', id).forUpdate().executeTakeFirst();
}

async function assertSizesInSet(trx: Tx, sizeSetId: number, sizeIds: number[]): Promise<void> {
  if (!sizeIds.length) return;
  const found = await trx.selectFrom('sizes').select('id').where('size_set_id', '=', sizeSetId).where('id', 'in', sizeIds).execute();
  if (found.length !== new Set(sizeIds).size) throw unprocessable('bad_sizes', 'Some sizes are not part of the chosen size set.');
}

export async function loadProduct(id: number) {
  const p = await db.selectFrom('products').selectAll().where('id', '=', id).executeTakeFirst();
  if (!p) throw notFound('Product');
  const [sizes, colours, photos, stock, ordered] = await Promise.all([
    db.selectFrom('product_sizes as ps').innerJoin('sizes as s', 's.id', 'ps.size_id').select(['s.id', 's.label', 's.sort_order']).where('ps.product_id', '=', id).orderBy('s.sort_order').execute(),
    db.selectFrom('colours').select(['id', 'name', 'hex', 'sort_order']).where('product_id', '=', id).orderBy('sort_order').orderBy('id').execute(),
    db.selectFrom('photos').select(['id', 'colour_id', 'kind', 'storage_key', 'width', 'height', 'sort_order', 'is_cover']).where('product_id', '=', id).orderBy('sort_order').orderBy('id').execute(),
    db.selectFrom('stock').select(['id', 'colour_id', 'size_id', 'on_hand', 'reserved', 'available']).where('product_id', '=', id).execute(),
    db.selectFrom('order_items').select('id').where('product_id', '=', id).limit(1).executeTakeFirst(),
  ]);
  // why the size set cannot be changed any more (null = it can): see PATCH /:id
  const sizeSetLock = stock.some((s) => s.on_hand > 0 || s.reserved > 0) ? ('stock' as const) : ordered ? ('orders' as const) : null;
  return {
    ...p,
    size_set_lock: sizeSetLock,
    is_featured: Boolean(p.is_featured),
    size_guide_on: Boolean(p.size_guide_on),
    sizes,
    colours,
    photos: photos.map((ph) => ({ ...ph, is_cover: Boolean(ph.is_cover), urls: imageUrls(ph.storage_key) })),
    stock,
  };
}

function productSet(b: z.infer<typeof ProductPatch>, current?: { published_at: Date | null }) {
  const set: Record<string, unknown> = {};
  if (b.title !== undefined) set.title = b.title;
  if (b.description !== undefined) set.description = b.description;
  if (b.fabricCare !== undefined) set.fabric_care = b.fabricCare;
  if (b.categoryId !== undefined) set.category_id = b.categoryId;
  if (b.sizeSetId !== undefined) set.size_set_id = b.sizeSetId;
  if (b.priceCents !== undefined) set.price_cents = b.priceCents;
  if (b.costCents !== undefined) set.cost_cents = b.costCents;
  if (b.isFeatured !== undefined) set.is_featured = b.isFeatured ? 1 : 0;
  if (b.sizeGuideOn !== undefined) set.size_guide_on = b.sizeGuideOn ? 1 : 0;
  if (b.sizeChartId !== undefined) set.size_chart_id = b.sizeChartId;
  if (b.status !== undefined) {
    set.status = b.status;
    if (b.status === 'published' && !current?.published_at) set.published_at = new Date();
  }
  return set;
}

function guideCheck(sizeGuideOn: boolean | undefined, chartId: number | null | undefined) {
  if (sizeGuideOn && !chartId) throw unprocessable('size_chart_required', 'Choose a size chart to show the size guide.');
}

/* -------------------------------- routes -------------------------------- */

export const productsRouter = Router();
// The product list (GET /) also feeds the promotion product picker and order edits,
// so promotions and orders staff may read it; everything else needs the products area.
productsRouter.use((req, res, next) => {
  if (req.method === 'GET' && req.staff) {
    if (req.path === '/' && (['promotions', 'orders'] as const).some((a) => can(req.staff!, a, 'view'))) return next();
    // order edits and exchanges need one product's colours, sizes and stock
    if (/^\/\d+$/.test(req.path) && can(req.staff, 'orders', 'edit')) return next();
  }
  return requireArea('products')(req, res, next);
});

const ListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.coerce.number().int().positive().optional(),
  status: z.enum(['draft', 'published', 'hidden']).optional(),
  featured: z.enum(['true', 'false']).optional(),
  lowStock: z.enum(['true']).optional(),
  /** add per-product stock figures (on hand, held, low and sold-out variants, colours, sizes) for the Stock page */
  stats: z.enum(['true']).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

productsRouter.get('/', async (req, res) => {
  const f = parse(ListQuery, req.query);
  const cursor = decodeCursor<{ id: number }>(f.cursor);
  let q = db
    .selectFrom('products as p')
    .innerJoin('categories as c', 'c.id', 'p.category_id')
    .select(['p.id', 'p.title', 'p.slug', 'p.price_cents', 'p.status', 'p.is_featured', 'p.updated_at', 'c.name as category'])
    .select((eb) => [
      eb.selectFrom('stock as s').select((e) => e.fn.coalesce(e.fn.sum<number>('s.available'), e.lit(0)).as('t')).whereRef('s.product_id', '=', 'p.id').as('stock_available'),
      eb.selectFrom('photos as ph').select('ph.storage_key').whereRef('ph.product_id', '=', 'p.id').orderBy('ph.is_cover', 'desc').orderBy('ph.sort_order').limit(1).as('cover_key'),
    ])
    .orderBy('p.id', 'desc')
    .limit(f.limit + 1);
  if (cursor) q = q.where('p.id', '<', cursor.id);
  if (f.category) q = q.where('p.category_id', '=', f.category);
  if (f.status) q = q.where('p.status', '=', f.status);
  if (f.featured) q = q.where('p.is_featured', '=', f.featured === 'true' ? 1 : 0);
  if (f.q) q = q.where((eb) => eb.or([eb('p.title', 'like', `%${f.q}%`), eb('p.slug', 'like', `%${f.q}%`)]));
  if (f.lowStock) {
    const threshold = (await getSettings()).lowStockThreshold;
    // NO_SEMIJOIN: walk products newest-first and probe each (about half match), instead of
    // materialising every low-stock product and sorting them (32 ms -> 0.4 ms on 20k products)
    q = q.where(sql<boolean>`EXISTS (SELECT /*+ NO_SEMIJOIN() */ 1 FROM stock s2 WHERE s2.product_id = p.id AND s2.available <= ${threshold})`);
  }
  const rows = await q.execute();
  const more = rows.length > f.limit;
  const items = rows.slice(0, f.limit).map((r) => ({
    ...r,
    is_featured: Boolean(r.is_featured),
    stock_available: Number(r.stock_available ?? 0),
    cover: r.cover_key ? imageUrls(r.cover_key).small : null,
  }));
  const nextCursor = more ? encodeCursor({ id: items[items.length - 1]!.id }) : null;
  if (!f.stats || !items.length) return res.json({ items, nextCursor });
  res.json({ items: await withStockStats(items), nextCursor });
});

/**
 * Stock figures for one page of products, counted over the sizes each product still offers
 * (the same cells the stock editor shows). Three grouped queries keyed by the page's ids.
 */
async function withStockStats<T extends { id: number }>(items: T[]) {
  const ids = items.map((i) => i.id);
  const threshold = (await getSettings()).lowStockThreshold;
  const [stock, colours, sizes] = await Promise.all([
    db
      .selectFrom('stock as s')
      .innerJoin('product_sizes as ps', (j) => j.onRef('ps.product_id', '=', 's.product_id').onRef('ps.size_id', '=', 's.size_id'))
      .select((eb) => [
        's.product_id',
        eb.fn.sum<number>('s.on_hand').as('on_hand'),
        eb.fn.sum<number>('s.reserved').as('reserved'),
        eb.fn.sum<number>('s.available').as('available'),
        eb.fn.countAll<number>().as('variants'),
        sql<number>`SUM(s.available <= 0)`.as('out'),
        sql<number>`SUM(s.available > 0 AND s.available <= ${threshold})`.as('low'),
      ])
      .where('s.product_id', 'in', ids)
      .groupBy('s.product_id')
      .execute(),
    db.selectFrom('colours').select((eb) => ['product_id', eb.fn.countAll<number>().as('n')]).where('product_id', 'in', ids).groupBy('product_id').execute(),
    db.selectFrom('product_sizes').select((eb) => ['product_id', eb.fn.countAll<number>().as('n')]).where('product_id', 'in', ids).groupBy('product_id').execute(),
  ]);
  const byId = new Map(stock.map((s) => [s.product_id, s]));
  const colourN = new Map(colours.map((c) => [c.product_id, Number(c.n)]));
  const sizeN = new Map(sizes.map((c) => [c.product_id, Number(c.n)]));
  return items.map((it) => {
    const s = byId.get(it.id);
    return {
      ...it,
      stock_on_hand: Number(s?.on_hand ?? 0),
      stock_reserved: Number(s?.reserved ?? 0),
      variant_count: Number(s?.variants ?? 0),
      variants_low: Number(s?.low ?? 0),
      variants_out: Number(s?.out ?? 0),
      colour_count: colourN.get(it.id) ?? 0,
      size_count: sizeN.get(it.id) ?? 0,
    };
  });
}

productsRouter.get('/:id', async (req, res) => {
  const p = await loadProduct(parse(Id, req.params.id));
  setEtag(res, p.updated_at);
  res.json(p);
});

productsRouter.post('/', async (req, res) => {
  const b = parse(ProductBody, req.body);
  if (b.colours.length && b.uncolouredStock?.length) throw unprocessable('mixed_colour_stock', 'Enter starting stock for coloured variants or uncoloured sizes, not both.');
  guideCheck(b.sizeGuideOn, b.sizeChartId);
  const id = await withSlugRetry(() => withTx(async (trx) => {
    await assertSizesInSet(trx, b.sizeSetId, b.sizeIds);
    const slug = await uniqueSlug(trx, b.slug || b.title);
    const r = await trx
      .insertInto('products')
      .values({
        ...(productSet(b) as object),
        title: b.title,
        slug,
        category_id: b.categoryId,
        size_set_id: b.sizeSetId,
        price_cents: b.priceCents,
        status: b.status,
        published_at: b.status === 'published' ? new Date() : null,
      } as never)
      .executeTakeFirstOrThrow();
    const pid = Number(r.insertId);
    if (b.sizeIds.length) await trx.insertInto('product_sizes').values([...new Set(b.sizeIds)].map((size_id) => ({ product_id: pid, size_id }))).execute();
    if (b.colours.length) await trx.insertInto('colours').values(b.colours.map((c, i) => ({ product_id: pid, name: c.name, hex: c.hex, sort_order: i + 1 }))).execute();
    await ensureStockRows(trx, pid);
    await applyStartingStock(trx, pid, b.colours, b.sizeIds);
    await applyUncolouredStartingStock(trx, pid, b.uncolouredStock, b.sizeIds);
    await refreshSearchText(trx, pid);
    await logActivity(trx, actorFrom(req), 'product', pid, 'create', undefined, b);
    return pid;
  }));
  cache.invalidate(TAGS.catalog);
  const p = await loadProduct(id);
  setEtag(res, p.updated_at);
  res.status(201).json(p);
});

productsRouter.patch('/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(ProductPatch, req.body);
  try {
    await withTx(async (trx) => {
      const before = await trx.selectFrom('products').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
      if (!before) throw notFound('Product');
      checkIfMatch(req, before.updated_at);
      guideCheck(b.sizeGuideOn ?? Boolean(before.size_guide_on), b.sizeChartId !== undefined ? b.sizeChartId : before.size_chart_id);
      if (b.sizeSetId !== undefined && b.sizeSetId !== before.size_set_id) {
        const used = await trx.selectFrom('stock').select('id').where('product_id', '=', id).where((eb) => eb.or([eb('on_hand', '>', 0), eb('reserved', '>', 0)])).executeTakeFirst();
        if (used) throw conflict('Set stock to 0 in every size before changing the size set.', 'stock_exists');
        // past orders point at this product's sizes: a different set would orphan them (audit P3.4)
        const ordered = await trx.selectFrom('order_items').select('id').where('product_id', '=', id).limit(1).executeTakeFirst();
        if (ordered) throw conflict('This product has been ordered, so its size set cannot change. Duplicate it and choose the other size set for the copy.', 'size_set_ordered');
        await trx.deleteFrom('stock').where('product_id', '=', id).execute();
        await trx.deleteFrom('product_sizes').where('product_id', '=', id).execute();
        // like a new product: offer every size of the new set (stock starts at 0)
        await sql`INSERT INTO product_sizes (product_id, size_id) SELECT ${id}, id FROM sizes WHERE size_set_id = ${b.sizeSetId}`.execute(trx);
        await ensureStockRows(trx, id);
      }
      const set = productSet(b, before);
      // the web address follows the name (spaces become "-"); an explicit slug still wins
      if (b.slug !== undefined) set.slug = await uniqueSlug(trx, b.slug, id);
      else if (b.title !== undefined && b.title !== before.title) set.slug = await uniqueSlug(trx, b.title, id);
      set.updated_at = new Date();
      await trx.updateTable('products').set(set).where('id', '=', id).execute();
      // keep the old address: the store answers it with a 301 to the new one (audit P9.2)
      if (typeof set.slug === 'string' && set.slug !== before.slug) {
        await trx.deleteFrom('product_slugs').where('slug', '=', set.slug).where('product_id', '=', id).execute();
        await trx.insertInto('product_slugs').values({ slug: before.slug, product_id: id }).ignore().execute();
      }
      if (b.categoryId !== undefined) await refreshSearchText(trx, id);
      await logActivity(trx, actorFrom(req), 'product', id, 'update', { price_cents: before.price_cents, status: before.status, title: before.title }, b);
    });
  } catch (e) {
    // a missing category, size set or chart: the error handler names which one (errno 1452)
    throw e;
  }
  cache.invalidate(TAGS.catalog);
  const p = await loadProduct(id);
  setEtag(res, p.updated_at);
  res.json(p);
});

/** Which sizes of the set this product comes in. Removing a size with stock is refused. */
productsRouter.put('/:id/sizes', async (req, res) => {
  const id = parse(Id, req.params.id);
  const { sizeIds } = parse(z.object({ sizeIds: z.array(z.number().int().positive()).max(40) }), req.body);
  await withTx(async (trx) => {
    const p = await trx.selectFrom('products').select(['id', 'size_set_id']).where('id', '=', id).forUpdate().executeTakeFirst();
    if (!p) throw notFound('Product');
    await assertSizesInSet(trx, p.size_set_id, sizeIds);
    const keep = [...new Set(sizeIds)];
    let removed = trx.selectFrom('stock').select('id').where('product_id', '=', id).where((eb) => eb.or([eb('on_hand', '>', 0), eb('reserved', '>', 0)]));
    if (keep.length) removed = removed.where('size_id', 'not in', keep);
    if (await removed.executeTakeFirst()) throw conflict('A size you removed still has stock. Set it to 0 first.', 'stock_exists');
    let delStock = trx.deleteFrom('stock').where('product_id', '=', id);
    let delSizes = trx.deleteFrom('product_sizes').where('product_id', '=', id);
    if (keep.length) {
      delStock = delStock.where('size_id', 'not in', keep);
      delSizes = delSizes.where('size_id', 'not in', keep);
    }
    await delStock.execute();
    await delSizes.execute();
    if (keep.length) await trx.insertInto('product_sizes').values(keep.map((size_id) => ({ product_id: id, size_id }))).ignore().execute();
    await ensureStockRows(trx, id);
    await trx.updateTable('products').set({ updated_at: new Date() }).where('id', '=', id).execute();
    await logActivity(trx, actorFrom(req), 'product', id, 'set_sizes', undefined, keep);
  });
  cache.invalidate(TAGS.catalog);
  res.json(await loadProduct(id));
});

productsRouter.post('/:id/colours', async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(z.object({ name: z.string().trim().min(1).max(60), hex: Hex }), req.body);
  let movedPieces = 0;
  try {
    await withTx(async (trx) => {
      movedPieces = 0;
      if (!(await trx.selectFrom('products').select('id').where('id', '=', id).forUpdate().executeTakeFirst())) throw notFound('Product');
      const max = await trx.selectFrom('colours').select((eb) => [eb.fn.max('sort_order').as('m'), eb.fn.countAll<number>().as('n')]).where('product_id', '=', id).executeTakeFirst();
      const r = await trx.insertInto('colours').values({ product_id: id, name: b.name, hex: b.hex, sort_order: Number(max?.m ?? 0) + 1 }).executeTakeFirstOrThrow();
      // the first colour of an uncoloured product takes over its no-colour stock (audit P3.3), so the
      // store never keeps a "No colour" choice next to the real colours
      if (!Number(max?.n ?? 0)) {
        const none = await trx.selectFrom('stock').select((eb) => eb.fn.sum<number>('on_hand').as('pieces')).where('product_id', '=', id).where('colour_id', 'is', null).executeTakeFirst();
        movedPieces = Number(none?.pieces ?? 0);
        await trx.updateTable('stock').set({ colour_id: Number(r.insertId) }).where('product_id', '=', id).where('colour_id', 'is', null).execute();
      }
      await ensureStockRows(trx, id);
      await refreshSearchText(trx, id);
      await trx.updateTable('products').set({ updated_at: new Date() }).where('id', '=', id).execute();
      await logActivity(trx, actorFrom(req), 'product', id, 'add_colour', undefined, b);
    });
  } catch (e) {
    if (isDuplicateKey(e, 'uq_colours_product_name')) throw conflict('This product already has that colour.', 'duplicate_colour');
    throw e;
  }
  cache.invalidate(TAGS.catalog);
  // movedStock: how many pieces of no-colour stock moved onto this first colour (0 when none did)
  res.status(201).json({ ...(await loadProduct(id)), movedStock: { colour: b.name, pieces: movedPieces } });
});

productsRouter.patch('/:id/colours/:colourId', async (req, res) => {
  const id = parse(Id, req.params.id);
  const colourId = parse(Id, req.params.colourId);
  const b = parse(z.object({ name: z.string().trim().min(1).max(60).optional(), hex: Hex.optional(), sortOrder: z.number().int().min(0).max(1000).optional() }), req.body);
  const set: Record<string, unknown> = {};
  if (b.name !== undefined) set.name = b.name;
  if (b.hex !== undefined) set.hex = b.hex;
  if (b.sortOrder !== undefined) set.sort_order = b.sortOrder;
  // an UPDATE with nothing to set is a MySQL syntax error, which used to surface as a 500
  if (!Object.keys(set).length) throw badRequest('Nothing to change: send a name, hex or sortOrder.');
  try {
    await withTx(async (trx) => {
      await lockProduct(trx, id);
      const before = await trx.selectFrom('colours').select(['name', 'hex', 'sort_order']).where('id', '=', colourId).where('product_id', '=', id).forUpdate().executeTakeFirst();
      if (!before) throw notFound('Colour');
      await trx.updateTable('colours').set(set).where('id', '=', colourId).where('product_id', '=', id).execute();
      await refreshSearchText(trx, id);
      await trx.updateTable('products').set({ updated_at: new Date() }).where('id', '=', id).execute();
      await logActivity(trx, actorFrom(req), 'product', id, 'update_colour', { colourId, ...before }, { colourId, ...b });
    });
  } catch (e) {
    if (isDuplicateKey(e, 'uq_colours_product_name')) throw conflict('This product already has that colour.', 'duplicate_colour');
    throw e;
  }
  cache.invalidate(TAGS.catalog);
  res.json(await loadProduct(id));
});

productsRouter.delete('/:id/colours/:colourId', async (req, res) => {
  const id = parse(Id, req.params.id);
  const colourId = parse(Id, req.params.colourId);
  await withTx(async (trx) => {
    await lockProduct(trx, id);
    const held = await trx.selectFrom('stock').select('id').where('colour_id', '=', colourId).where('reserved', '>', 0).forUpdate().executeTakeFirst();
    if (held) throw conflict('Open orders are holding this colour. Ship or cancel them first.', 'stock_reserved');
    const r = await trx.deleteFrom('colours').where('id', '=', colourId).where('product_id', '=', id).executeTakeFirst();
    if (!Number(r.numDeletedRows)) throw notFound('Colour');
    // the last colour gone: the product is uncoloured again and needs its no-colour stock rows (audit P3.5)
    await ensureStockRows(trx, id);
    await refreshSearchText(trx, id);
    await trx.updateTable('products').set({ updated_at: new Date() }).where('id', '=', id).execute();
    await logActivity(trx, actorFrom(req), 'product', id, 'remove_colour', undefined, { colourId });
  });
  cache.invalidate(TAGS.catalog);
  res.json(await loadProduct(id));
});

/**
 * Stock grid save. `set` replaces the count on hand; `add` adds to it (deliveries).
 * Counts below what open orders hold are refused by ck_stock_reserved.
 */
productsRouter.put('/:id/stock', async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(
    z.object({
      items: z
        .array(z.object({ colourId: z.number().int().positive().nullable(), sizeId: z.number().int().positive(), set: z.number().int().min(0).max(100000).optional(), add: z.number().int().min(-100000).max(100000).optional() }))
        .min(1)
        .max(400),
    }),
    req.body,
  );
  try {
    await withTx(async (trx) => {
      // the product first, then its stock rows in id order (deadlock-safe), then apply
      await lockProduct(trx, id);
      const rows = await trx.selectFrom('stock').select(['id', 'colour_id', 'size_id', 'on_hand', 'reserved']).where('product_id', '=', id).orderBy('id').forUpdate().execute();
      const byKey = new Map(rows.map((r) => [`${r.colour_id ?? 'none'}:${r.size_id}`, r]));
      const changes: unknown[] = [];
      for (const it of b.items) {
        const row = byKey.get(`${it.colourId ?? 'none'}:${it.sizeId}`);
        if (!row) throw unprocessable('bad_variant', 'That colour and size is not offered for this product.');
        const next = it.set !== undefined ? it.set : row.on_hand + (it.add ?? 0);
        if (next < 0) throw unprocessable('below_zero', `Only ${row.on_hand} on hand; stock cannot go below 0.`, { colourId: it.colourId, sizeId: it.sizeId, onHand: row.on_hand });
        if (next < row.reserved) throw conflict(`Open orders hold ${row.reserved} of this size; stock cannot go below that.`, 'below_reserved', { colourId: it.colourId, sizeId: it.sizeId, reserved: row.reserved });
        if (next !== row.on_hand) {
          await trx.updateTable('stock').set({ on_hand: next }).where('id', '=', row.id).execute();
          changes.push({ colourId: it.colourId, sizeId: it.sizeId, from: row.on_hand, to: next });
        }
      }
      if (changes.length) {
        await trx.updateTable('products').set({ updated_at: new Date() }).where('id', '=', id).execute();
        await logActivity(trx, actorFrom(req), 'product', id, 'stock', undefined, changes);
      }
    });
  } catch (e) {
    if (mysqlErrno(e) === 3819) throw conflict('Stock cannot go below what open orders hold.', 'below_reserved');
    throw e;
  }
  cache.invalidate(TAGS.catalog);
  res.json(await loadProduct(id));
});

productsRouter.post('/:id/duplicate', async (req, res) => {
  const id = parse(Id, req.params.id);
  // the copy may use another size set (audit P3.4); without it the copy keeps the original's sizes
  const { sizeSetId } = parse(z.object({ sizeSetId: z.number().int().positive().optional() }), req.body ?? {});
  const newId = await withSlugRetry(() => withTx(async (trx) => {
    const p = await trx.selectFrom('products').selectAll().where('id', '=', id).executeTakeFirst();
    if (!p) throw notFound('Product');
    const { id: _old, created_at: _c, updated_at: _u, published_at: _p, available: _a, ...rest } = p as typeof p & { available?: number };
    void _old; void _c; void _u; void _p; void _a;
    const title = `${p.title} (copy)`.slice(0, 200);
    const newSet = sizeSetId !== undefined && sizeSetId !== p.size_set_id ? sizeSetId : null;
    const r = await trx.insertInto('products').values({ ...rest, ...(newSet ? { size_set_id: newSet, size_chart_id: p.size_chart_id } : {}), title, slug: await uniqueSlug(trx, title), status: 'draft', is_featured: 0, published_at: null }).executeTakeFirstOrThrow();
    const nid = Number(r.insertId);
    if (newSet) await sql`INSERT INTO product_sizes (product_id, size_id) SELECT ${nid}, id FROM sizes WHERE size_set_id = ${newSet}`.execute(trx);
    else await sql`INSERT INTO product_sizes (product_id, size_id) SELECT ${nid}, size_id FROM product_sizes WHERE product_id = ${id}`.execute(trx);
    await sql`INSERT INTO colours (product_id, name, hex, sort_order) SELECT ${nid}, name, hex, sort_order FROM colours WHERE product_id = ${id}`.execute(trx);
    await ensureStockRows(trx, nid);
    await refreshSearchText(trx, nid);
    await logActivity(trx, actorFrom(req), 'product', nid, 'duplicate', undefined, { from: id });
    return nid;
  }));
  res.status(201).json(await loadProduct(newId));
});

productsRouter.post('/bulk', async (req, res) => {
  const b = parse(
    z.object({
      ids: z.array(z.number().int().positive()).min(1).max(500),
      action: z.enum(['publish', 'hide', 'draft', 'feature', 'unfeature', 'setCategory']),
      categoryId: z.number().int().positive().optional(),
    }),
    req.body,
  );
  const ids = [...new Set(b.ids)];
  const updated = await withTx(async (trx) => {
    let r;
    switch (b.action) {
      case 'publish':
        r = await trx.updateTable('products').set({ status: 'published', published_at: sql`COALESCE(published_at, NOW(3))`, updated_at: new Date() }).where('id', 'in', ids).executeTakeFirst();
        break;
      case 'hide':
      case 'draft':
        r = await trx.updateTable('products').set({ status: b.action === 'hide' ? 'hidden' : 'draft', updated_at: new Date() }).where('id', 'in', ids).executeTakeFirst();
        break;
      case 'feature':
      case 'unfeature':
        r = await trx.updateTable('products').set({ is_featured: b.action === 'feature' ? 1 : 0, updated_at: new Date() }).where('id', 'in', ids).executeTakeFirst();
        break;
      case 'setCategory':
        if (!b.categoryId) throw unprocessable('category_required', 'Choose a category.');
        r = await trx.updateTable('products').set({ category_id: b.categoryId, updated_at: new Date() }).where('id', 'in', ids).executeTakeFirst();
        for (const pid of ids) await refreshSearchText(trx, pid);
        break;
    }
    const n = Number(r?.numUpdatedRows ?? 0);
    // nothing matched (for example only unknown ids): nothing changed, so nothing to log
    if (n) await logActivity(trx, actorFrom(req), 'product', null, `bulk_${b.action}`, undefined, b);
    return n;
  });
  cache.invalidate(TAGS.catalog);
  res.json({ updated });
});

/* -------------------------------- photos -------------------------------- */

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 10 },
});
const PhotoKind = z.enum(['product', 'lifestyle']);

productsRouter.post('/:id/photos', upload.array('files', 10), async (req, res) => {
  const id = parse(Id, req.params.id);
  const colourId = req.body?.colourId ? parse(Id, req.body.colourId) : null;
  // product shot (default) or lifestyle photo worn by a model (docs/store-restyle-plan.md, D2)
  const kind = req.body?.kind ? parse(PhotoKind, req.body.kind) : 'product';
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) throw unprocessable('no_files', 'Choose at least one photo.');
  const product = await db.selectFrom('products').select('id').where('id', '=', id).executeTakeFirst();
  if (!product) throw notFound('Product');
  if (colourId) {
    const c = await db.selectFrom('colours').select('id').where('id', '=', colourId).where('product_id', '=', id).executeTakeFirst();
    if (!c) throw notFound('Colour');
  }
  // Process images before the transaction so the database is never held during slow work
  const stored: StoredImage[] = [];
  try {
    for (const f of files) stored.push(await processPhoto(f.buffer, `products/${id}`));
  } catch (e) {
    await storage.remove(stored.flatMap((s) => imageKeys(s.baseKey)));
    throw e;
  }
  try {
    await withTx(async (trx) => {
      const max = await trx.selectFrom('photos').select((eb) => [eb.fn.max('sort_order').as('m'), eb.fn.sum<number>('is_cover').as('covers')]).where('product_id', '=', id).forUpdate().executeTakeFirst();
      let order = Number(max?.m ?? 0);
      // the cover must be a product shot (audit P3.13): a worn photo never becomes it on upload
      const hasCover = Number(max?.covers ?? 0) > 0;
      await trx
        .insertInto('photos')
        .values(stored.map((s, i) => ({ product_id: id, colour_id: colourId, storage_key: s.baseKey, kind, width: s.width, height: s.height, sort_order: ++order, is_cover: !hasCover && kind === 'product' && i === 0 ? 1 : 0 })))
        .execute();
      await trx.updateTable('products').set({ updated_at: new Date() }).where('id', '=', id).execute();
      await logActivity(trx, actorFrom(req), 'product', id, 'add_photos', undefined, { count: stored.length });
    });
  } catch (e) {
    await storage.remove(stored.flatMap((s) => imageKeys(s.baseKey)));
    throw e;
  }
  cache.invalidate(TAGS.catalog);
  res.status(201).json(await loadProduct(id));
});

productsRouter.put('/:id/photos/order', async (req, res) => {
  const id = parse(Id, req.params.id);
  const { ids } = parse(z.object({ ids: z.array(z.number().int().positive()).min(1).max(100) }), req.body);
  await withTx(async (trx) => {
    if (!(await trx.selectFrom('products').select('id').where('id', '=', id).forUpdate().executeTakeFirst())) throw notFound('Product');
    const all = await trx.selectFrom('photos').select('id').where('product_id', '=', id).execute();
    checkFullList(all.map((r) => r.id), ids, 'photo');
    await trx.updateTable('photos').set({ sort_order: positions(ids) }).where('id', 'in', ids).where('product_id', '=', id).execute();
    await logActivity(trx, actorFrom(req), 'product', id, 'reorder_photos', undefined, ids);
  });
  cache.invalidate(TAGS.catalog);
  res.json(await loadProduct(id));
});

productsRouter.patch('/:id/photos/:photoId', async (req, res) => {
  const id = parse(Id, req.params.id);
  const photoId = parse(Id, req.params.photoId);
  const b = parse(z.object({ isCover: z.literal(true).optional(), colourId: z.number().int().positive().nullable().optional(), kind: PhotoKind.optional() }), req.body);
  await withTx(async (trx) => {
    const ph = await trx.selectFrom('photos').select(['id', 'colour_id', 'is_cover', 'kind']).where('id', '=', photoId).where('product_id', '=', id).forUpdate().executeTakeFirst();
    if (!ph) throw notFound('Photo');
    const kind = b.kind ?? ph.kind;
    if (b.isCover && kind === 'lifestyle') throw unprocessable('cover_not_product_shot', 'The cover must be a product shot. Mark this photo as a product shot first, or choose another cover.');
    if (b.isCover) {
      await trx.updateTable('photos').set({ is_cover: 0 }).where('product_id', '=', id).execute();
      await trx.updateTable('photos').set({ is_cover: 1 }).where('id', '=', photoId).execute();
    }
    if (b.colourId !== undefined) {
      if (b.colourId && !(await trx.selectFrom('colours').select('id').where('id', '=', b.colourId).where('product_id', '=', id).executeTakeFirst())) throw notFound('Colour');
      await trx.updateTable('photos').set({ colour_id: b.colourId }).where('id', '=', photoId).execute();
    }
    if (b.kind !== undefined) await trx.updateTable('photos').set({ kind: b.kind }).where('id', '=', photoId).execute();
    // a cover turned into a worn photo hands the cover to the next product shot
    if (b.kind === 'lifestyle' && ph.is_cover && !b.isCover) {
      await trx.updateTable('photos').set({ is_cover: 0 }).where('id', '=', photoId).execute();
      const next = await trx.selectFrom('photos').select('id').where('product_id', '=', id).where('kind', '=', 'product').where('id', '!=', photoId).orderBy('sort_order').orderBy('id').limit(1).executeTakeFirst();
      if (next) await trx.updateTable('photos').set({ is_cover: 1 }).where('id', '=', next.id).execute();
    }
    if (b.isCover || b.colourId !== undefined || b.kind !== undefined) await logActivity(trx, actorFrom(req), 'product', id, 'update_photo', { photoId, colourId: ph.colour_id, isCover: Boolean(ph.is_cover), kind: ph.kind }, { photoId, ...b });
  });
  cache.invalidate(TAGS.catalog);
  res.json(await loadProduct(id));
});

productsRouter.delete('/:id/photos/:photoId', async (req, res) => {
  const id = parse(Id, req.params.id);
  const photoId = parse(Id, req.params.photoId);
  const key = await withTx(async (trx) => {
    const ph = await trx.selectFrom('photos').select(['id', 'storage_key', 'is_cover']).where('id', '=', photoId).where('product_id', '=', id).forUpdate().executeTakeFirst();
    if (!ph) throw notFound('Photo');
    await trx.deleteFrom('photos').where('id', '=', photoId).execute();
    if (ph.is_cover) {
      const next = await trx.selectFrom('photos').select('id').where('product_id', '=', id).where('kind', '=', 'product').orderBy('sort_order').limit(1).executeTakeFirst();
      if (next) await trx.updateTable('photos').set({ is_cover: 1 }).where('id', '=', next.id).execute();
    }
    await logActivity(trx, actorFrom(req), 'product', id, 'remove_photo', undefined, { photoId });
    return ph.storage_key;
  });
  // files are removed only after the database change has committed
  await storage.remove(imageKeys(key));
  cache.invalidate(TAGS.catalog);
  res.json(await loadProduct(id));
});
