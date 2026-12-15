import { Router } from 'express';
import multer from 'multer';
import { sql } from 'kysely';
import { z } from 'zod';
import { db, isDuplicateKey, withTx, type Tx } from '../db/index.ts';
import { actorFrom, logActivity } from '../lib/audit.ts';
import { cache, TAGS } from '../lib/cache.ts';
import { checkIfMatch, setEtag } from '../lib/etag.ts';
import { processPhoto } from '../lib/image-queue.ts';
import { checkFullList, positions } from '../lib/sort-order.ts';
import { conflict, notFound, parse, patchOf, unprocessable } from '../lib/errors.ts';
import { imageKeys, imageUrls, processImage } from '../lib/images.ts';
import { storage } from '../lib/storage.ts';
import { slugify } from '../lib/util.ts';
import { requireArea } from '../middleware/core.ts';
import type { NextFunction, Request, Response } from 'express';
import { forbidden, unauthorized } from '../lib/errors.ts';
import { can } from '../types.ts';

/**
 * Reading categories, size sets and charts is needed by the product editor, promotions and
 * codes, so anyone who can view those areas may read them; changing them still needs catalog edit.
 */
function catalogAccess(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') return requireArea('catalog')(req, res, next);
  if (!req.staff) throw unauthorized();
  if ((['catalog', 'products', 'promotions', 'codes_loyalty'] as const).some((a) => can(req.staff!, a, 'view'))) return next();
  throw forbidden();
}

const Id = z.coerce.number().int().positive();
const IdList = z.object({ ids: z.array(z.number().int().positive()).min(1).max(500) });

/* ------------------------------ categories ------------------------------ */

const CategoryBody = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().max(140).optional(),
  parentId: z.number().int().positive().nullable().optional(),
  imageKey: z.string().max(255).nullable().optional(),
  isVisible: z.boolean().optional(),
  /** a short line for the Shop menu and the category page; empty clears it */
  blurb: z.string().trim().max(200).nullable().optional(),
});

/**
 * The web address follows the name ("Summer Dresses" -> summer-dresses). When another
 * category already has it, -2, -3 ... is added instead of refusing the save.
 */
async function freeCategorySlug(trx: Tx, base: string, exceptId?: number): Promise<string> {
  const taken = new Set(
    (await trx.selectFrom('categories').select(['id', 'slug']).where((eb) => eb.or([eb('slug', '=', base), eb('slug', 'like', `${base}-%`)])).execute())
      .filter((r) => r.id !== exceptId)
      .map((r) => r.slug),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * A category may sit directly under a top-level category only (the store menu has two levels), and
 * a category with sub-categories of its own stays at the top. That also rules out cycles (audit P3.12).
 */
async function checkParent(trx: Tx, id: number | null, parentId: number | null | undefined): Promise<void> {
  if (!parentId) return;
  if (id !== null && parentId === id) throw conflict('A category cannot be its own parent.');
  const parent = await trx.selectFrom('categories').select(['id', 'parent_id', 'name']).where('id', '=', parentId).executeTakeFirst();
  if (!parent) throw unprocessable('parent_not_found', 'The category you chose to put this inside does not exist.');
  if (parent.parent_id) throw unprocessable('parent_not_top_level', `${parent.name} is itself inside another category. Categories go one level deep: choose a top-level category.`);
  if (id !== null && (await trx.selectFrom('categories').select('id').where('parent_id', '=', id).limit(1).executeTakeFirst())) {
    throw unprocessable('category_has_children', 'This category has sub-categories, so it has to stay at the top level.');
  }
}

export const categoriesRouter = Router();
categoriesRouter.use(catalogAccess);

categoriesRouter.get('/', async (_req, res) => {
  const rows = await db
    .selectFrom('categories as c')
    .leftJoin('products as p', 'p.category_id', 'c.id')
    .select(['c.id', 'c.parent_id', 'c.name', 'c.slug', 'c.blurb', 'c.image_key', 'c.sort_order', 'c.is_visible', 'c.updated_at'])
    .select((eb) => eb.fn.count<number>('p.id').as('product_count'))
    .groupBy('c.id')
    .orderBy('c.sort_order')
    .orderBy('c.id')
    .execute();
  res.json({ items: rows.map((r) => ({ ...r, is_visible: Boolean(r.is_visible), product_count: Number(r.product_count), image: r.image_key ? imageUrls(r.image_key).small : null })) });
});

categoriesRouter.post('/', async (req, res) => {
  const b = parse(CategoryBody, req.body);
  try {
    const id = await withTx(async (trx) => {
      await checkParent(trx, null, b.parentId);
      const maxOrder = await trx.selectFrom('categories').select((eb) => eb.fn.max('sort_order').as('m')).executeTakeFirst();
      const r = await trx
        .insertInto('categories')
        .values({
          name: b.name,
          slug: b.slug ? slugify(b.slug) : await freeCategorySlug(trx, slugify(b.name)),
          parent_id: b.parentId ?? null,
          image_key: b.imageKey ?? null,
          blurb: b.blurb || null,
          is_visible: b.isVisible === false ? 0 : 1,
          sort_order: Number(maxOrder?.m ?? 0) + 1,
        })
        .executeTakeFirstOrThrow();
      await logActivity(trx, actorFrom(req), 'category', Number(r.insertId), 'create', undefined, b);
      return Number(r.insertId);
    });
    cache.invalidate(TAGS.catalog);
    const row = await db.selectFrom('categories').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
    res.status(201).json({ ...row, is_visible: Boolean(row.is_visible) });
  } catch (e) {
    if (isDuplicateKey(e, 'uq_categories_slug')) throw conflict('Another category already uses this address.', 'slug_taken');
    throw e;
  }
});

categoriesRouter.patch('/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(patchOf(CategoryBody), req.body);
  if (b.parentId === id) throw conflict('A category cannot be its own parent.');
  try {
    await withTx(async (trx) => {
      const before = await trx.selectFrom('categories').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
      if (!before) throw notFound('Category');
      checkIfMatch(req, before.updated_at);
      if (b.parentId !== undefined && b.parentId !== before.parent_id) await checkParent(trx, id, b.parentId);
      const set: Record<string, unknown> = { updated_at: new Date() };
      if (b.name !== undefined) set.name = b.name;
      if (b.slug !== undefined) set.slug = slugify(b.slug);
      else if (b.name !== undefined && b.name !== before.name) set.slug = await freeCategorySlug(trx, slugify(b.name), id);
      if (b.parentId !== undefined) set.parent_id = b.parentId;
      if (b.imageKey !== undefined) set.image_key = b.imageKey;
      if (b.isVisible !== undefined) set.is_visible = b.isVisible ? 1 : 0;
      if (b.blurb !== undefined) set.blurb = b.blurb || null;
      await trx.updateTable('categories').set(set).where('id', '=', id).execute();
      await logActivity(trx, actorFrom(req), 'category', id, 'update', before, b);
    });
  } catch (e) {
    if (isDuplicateKey(e, 'uq_categories_slug')) throw conflict('Another category already uses this address.', 'slug_taken');
    throw e;
  }
  cache.invalidate(TAGS.catalog);
  const row = await db.selectFrom('categories').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
  setEtag(res, row.updated_at);
  res.json({ ...row, is_visible: Boolean(row.is_visible) });
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });

/** The category's picture (shown on the store's home page). Replacing it deletes the old files. */
categoriesRouter.put('/:id/image', upload.single('image'), async (req, res) => {
  const id = parse(Id, req.params.id);
  if (!req.file) throw unprocessable('image_required', 'Choose a picture.');
  const before = await db.selectFrom('categories').select(['image_key']).where('id', '=', id).executeTakeFirst();
  if (!before) throw notFound('Category');
  const file = req.file;
  const img = await processPhoto(file.buffer, 'categories');
  try {
    await db.updateTable('categories').set({ image_key: img.baseKey, updated_at: new Date() }).where('id', '=', id).execute();
  } catch (e) {
    await storage.remove(imageKeys(img.baseKey));
    throw e;
  }
  if (before.image_key) await storage.remove(imageKeys(before.image_key));
  await logActivity(db, actorFrom(req), 'category', id, 'image', { image_key: before.image_key }, { image_key: img.baseKey });
  cache.invalidate(TAGS.catalog);
  const row = await db.selectFrom('categories').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
  res.json({ ...row, image: imageUrls(img.baseKey).small });
});

categoriesRouter.delete('/:id/image', async (req, res) => {
  const id = parse(Id, req.params.id);
  const before = await db.selectFrom('categories').select(['image_key']).where('id', '=', id).executeTakeFirst();
  if (!before) throw notFound('Category');
  if (before.image_key) {
    await db.updateTable('categories').set({ image_key: null, updated_at: new Date() }).where('id', '=', id).execute();
    await storage.remove(imageKeys(before.image_key));
    await logActivity(db, actorFrom(req), 'category', id, 'image_remove', { image_key: before.image_key }, undefined);
    cache.invalidate(TAGS.catalog);
  }
  res.status(204).end();
});

/**
 * Delete a category nothing uses (audit P9.1, D5): no products, no sub-categories, and no promotion
 * or code aimed at it. Otherwise the answer says what to do instead ("hide it").
 */
categoriesRouter.delete('/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  const imageKey = await withTx(async (trx) => {
    const before = await trx.selectFrom('categories').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
    if (!before) throw notFound('Category');
    const products = Number((await trx.selectFrom('products').select((eb) => eb.fn.countAll<number>().as('n')).where('category_id', '=', id).executeTakeFirstOrThrow()).n);
    if (products) throw conflict(`${products} ${products === 1 ? 'product is' : 'products are'} in “${before.name}”. Move ${products === 1 ? 'it' : 'them'} to another category first, or hide the category instead.`, 'category_in_use', { products });
    const kids = Number((await trx.selectFrom('categories').select((eb) => eb.fn.countAll<number>().as('n')).where('parent_id', '=', id).executeTakeFirstOrThrow()).n);
    if (kids) throw conflict(`“${before.name}” has ${kids} ${kids === 1 ? 'sub-category' : 'sub-categories'}. Delete or move ${kids === 1 ? 'it' : 'them'} first.`, 'category_has_children', { children: kids });
    const [promos, codes] = await Promise.all([
      trx.selectFrom('promotion_categories').select((eb) => eb.fn.countAll<number>().as('n')).where('category_id', '=', id).executeTakeFirstOrThrow(),
      trx.selectFrom('promo_code_categories').select((eb) => eb.fn.countAll<number>().as('n')).where('category_id', '=', id).executeTakeFirstOrThrow(),
    ]);
    if (Number(promos.n) || Number(codes.n)) throw conflict(`A promotion or a code is aimed at “${before.name}”. Change it first, or hide the category instead.`, 'category_in_use', { promotions: Number(promos.n), codes: Number(codes.n) });
    await trx.deleteFrom('categories').where('id', '=', id).execute();
    await logActivity(trx, actorFrom(req), 'category', id, 'delete', { name: before.name, slug: before.slug }, undefined);
    return before.image_key;
  });
  // the picture's files go only after the delete has committed
  if (imageKey) await storage.remove(imageKeys(imageKey));
  cache.invalidate(TAGS.catalog);
  res.status(204).end();
});

categoriesRouter.put('/order', async (req, res) => {
  const { ids } = parse(IdList, req.body);
  await withTx(async (trx) => {
    const all = await trx.selectFrom('categories').select('id').forUpdate().execute();
    checkFullList(all.map((r) => r.id), ids, 'category');
    await trx.updateTable('categories').set({ sort_order: positions(ids) }).where('id', 'in', ids).execute();
    await logActivity(trx, actorFrom(req), 'category', null, 'reorder', undefined, ids);
  });
  cache.invalidate(TAGS.catalog);
  res.status(204).end();
});

/* ------------------------------- size sets ------------------------------- */

export const sizeSetsRouter = Router();
sizeSetsRouter.use(catalogAccess);

async function loadSizeSets(id?: number) {
  let q = db.selectFrom('size_sets').select(['id', 'name', 'updated_at']).orderBy('name');
  if (id) q = q.where('id', '=', id);
  const sets = await q.execute();
  const sizes = sets.length
    ? await db.selectFrom('sizes').select(['id', 'size_set_id', 'label', 'sort_order']).where('size_set_id', 'in', sets.map((s) => s.id)).orderBy('sort_order').execute()
    : [];
  return sets.map((s) => ({ ...s, sizes: sizes.filter((z) => z.size_set_id === s.id) }));
}

sizeSetsRouter.get('/', async (_req, res) => {
  res.json({ items: await loadSizeSets() });
});

sizeSetsRouter.post('/', async (req, res) => {
  const b = parse(z.object({ name: z.string().trim().min(1).max(80), sizes: z.array(z.string().trim().min(1).max(20)).min(1).max(40) }), req.body);
  if (new Set(b.sizes.map((s) => s.toLowerCase())).size !== b.sizes.length) throw conflict('Each size can appear only once.', 'duplicate_size');
  try {
    const id = await withTx(async (trx) => {
      const r = await trx.insertInto('size_sets').values({ name: b.name }).executeTakeFirstOrThrow();
      const setId = Number(r.insertId);
      await trx.insertInto('sizes').values(b.sizes.map((label, i) => ({ size_set_id: setId, label, sort_order: i + 1 }))).execute();
      await logActivity(trx, actorFrom(req), 'size_set', setId, 'create', undefined, b);
      return setId;
    });
    res.status(201).json((await loadSizeSets(id))[0]);
  } catch (e) {
    if (isDuplicateKey(e, 'uq_size_sets_name')) throw conflict('A size set with this name already exists.', 'name_taken');
    throw e;
  }
});

sizeSetsRouter.post('/:id/sizes', async (req, res) => {
  const setId = parse(Id, req.params.id);
  const { label } = parse(z.object({ label: z.string().trim().min(1).max(20) }), req.body);
  try {
    await withTx(async (trx) => {
      const set = await trx.selectFrom('size_sets').select('id').where('id', '=', setId).forUpdate().executeTakeFirst();
      if (!set) throw notFound('Size set');
      const max = await trx.selectFrom('sizes').select((eb) => eb.fn.max('sort_order').as('m')).where('size_set_id', '=', setId).executeTakeFirst();
      await trx.insertInto('sizes').values({ size_set_id: setId, label, sort_order: Number(max?.m ?? 0) + 1 }).execute();
      await trx.updateTable('size_sets').set({ updated_at: new Date() }).where('id', '=', setId).execute();
      await logActivity(trx, actorFrom(req), 'size_set', setId, 'add_size', undefined, { label });
    });
  } catch (e) {
    if (isDuplicateKey(e, 'uq_sizes_set_label')) throw conflict('This size already exists in the set.', 'duplicate_size');
    throw e;
  }
  cache.invalidate(TAGS.catalog);
  res.status(201).json((await loadSizeSets(setId))[0]);
});

sizeSetsRouter.patch('/:id', async (req, res) => {
  const setId = parse(Id, req.params.id);
  const b = parse(z.object({ name: z.string().trim().min(1).max(80) }), req.body);
  const r = await db.updateTable('size_sets').set({ name: b.name }).where('id', '=', setId).executeTakeFirst();
  if (!Number(r.numUpdatedRows)) throw notFound('Size set');
  await logActivity(db, actorFrom(req), 'size_set', setId, 'rename', undefined, b);
  res.json((await loadSizeSets(setId))[0]);
});

sizeSetsRouter.patch('/:id/sizes/:sizeId', async (req, res) => {
  const setId = parse(Id, req.params.id);
  const sizeId = parse(Id, req.params.sizeId);
  const { label } = parse(z.object({ label: z.string().trim().min(1).max(20) }), req.body);
  try {
    const r = await db.updateTable('sizes').set({ label }).where('id', '=', sizeId).where('size_set_id', '=', setId).executeTakeFirst();
    if (!Number(r.numUpdatedRows)) throw notFound('Size');
  } catch (e) {
    if (isDuplicateKey(e, 'uq_sizes_set_label')) throw conflict('This size already exists in the set.', 'duplicate_size');
    throw e;
  }
  await logActivity(db, actorFrom(req), 'size', sizeId, 'rename', undefined, { label });
  cache.invalidate(TAGS.catalog);
  res.json((await loadSizeSets(setId))[0]);
});

sizeSetsRouter.put('/:id/order', async (req, res) => {
  const setId = parse(Id, req.params.id);
  const { ids } = parse(IdList, req.body);
  await withTx(async (trx) => {
    const set = await trx.selectFrom('size_sets').select('id').where('id', '=', setId).forUpdate().executeTakeFirst();
    if (!set) throw notFound('Size set');
    const all = await trx.selectFrom('sizes').select('id').where('size_set_id', '=', setId).execute();
    checkFullList(all.map((r) => r.id), ids, 'size');
    await trx.updateTable('sizes').set({ sort_order: positions(ids) }).where('id', 'in', ids).where('size_set_id', '=', setId).execute();
    await trx.updateTable('size_sets').set({ updated_at: new Date() }).where('id', '=', setId).execute();
    await logActivity(trx, actorFrom(req), 'size_set', setId, 'reorder_sizes', undefined, ids);
  });
  cache.invalidate(TAGS.catalog);
  res.json((await loadSizeSets(setId))[0]);
});

/**
 * Delete one size of a set (audit P9.1). Refused while a product offers it, stock is kept for it or an
 * order line names it: those records would lose their size.
 */
async function sizeUsage(trx: Tx, sizeIds: number[]) {
  if (!sizeIds.length) return { products: 0, stock: 0, orders: 0 };
  const count = async (table: 'product_sizes' | 'stock' | 'order_items') =>
    Number((await trx.selectFrom(table).select((eb) => eb.fn.countAll<number>().as('n')).where('size_id', 'in', sizeIds).executeTakeFirstOrThrow()).n);
  const [products, stock, orders] = await Promise.all([count('product_sizes'), count('stock'), count('order_items')]);
  return { products, stock, orders };
}

function sizeInUse(what: string, u: { products: number; stock: number; orders: number }) {
  const why = [u.products && `${u.products} ${u.products === 1 ? 'product offers' : 'products offer'} it`, u.orders && `${u.orders} order ${u.orders === 1 ? 'line uses' : 'lines use'} it`, !u.products && u.stock && 'stock is kept for it']
    .filter(Boolean)
    .join(' and ');
  return conflict(`${what} cannot be deleted: ${why}.`, 'size_in_use', u);
}

sizeSetsRouter.delete('/:id/sizes/:sizeId', async (req, res) => {
  const setId = parse(Id, req.params.id);
  const sizeId = parse(Id, req.params.sizeId);
  await withTx(async (trx) => {
    const set = await trx.selectFrom('size_sets').select('id').where('id', '=', setId).forUpdate().executeTakeFirst();
    if (!set) throw notFound('Size set');
    const size = await trx.selectFrom('sizes').select(['id', 'label']).where('id', '=', sizeId).where('size_set_id', '=', setId).executeTakeFirst();
    if (!size) throw notFound('Size');
    const left = Number((await trx.selectFrom('sizes').select((eb) => eb.fn.countAll<number>().as('n')).where('size_set_id', '=', setId).executeTakeFirstOrThrow()).n);
    if (left <= 1) throw conflict('A size set needs at least one size. Delete the whole set instead.', 'last_size');
    const used = await sizeUsage(trx, [sizeId]);
    if (used.products || used.stock || used.orders) throw sizeInUse(`Size ${size.label}`, used);
    await trx.deleteFrom('sizes').where('id', '=', sizeId).execute();
    await trx.updateTable('size_sets').set({ updated_at: new Date() }).where('id', '=', setId).execute();
    await logActivity(trx, actorFrom(req), 'size', sizeId, 'delete', { label: size.label, sizeSetId: setId }, undefined);
  });
  cache.invalidate(TAGS.catalog);
  res.json((await loadSizeSets(setId))[0]);
});

sizeSetsRouter.delete('/:id', async (req, res) => {
  const setId = parse(Id, req.params.id);
  await withTx(async (trx) => {
    const set = await trx.selectFrom('size_sets').select(['id', 'name']).where('id', '=', setId).forUpdate().executeTakeFirst();
    if (!set) throw notFound('Size set');
    const products = Number((await trx.selectFrom('products').select((eb) => eb.fn.countAll<number>().as('n')).where('size_set_id', '=', setId).executeTakeFirstOrThrow()).n);
    if (products) throw conflict(`${products} ${products === 1 ? 'product uses' : 'products use'} the size set “${set.name}”. Duplicate ${products === 1 ? 'it' : 'them'} into another set, or keep this one.`, 'size_set_in_use', { products });
    const sizes = (await trx.selectFrom('sizes').select('id').where('size_set_id', '=', setId).execute()).map((r) => r.id);
    const used = await sizeUsage(trx, sizes);
    if (used.products || used.stock || used.orders) throw sizeInUse(`The size set “${set.name}”`, used);
    await trx.deleteFrom('sizes').where('size_set_id', '=', setId).execute();
    await trx.deleteFrom('size_sets').where('id', '=', setId).execute();
    await logActivity(trx, actorFrom(req), 'size_set', setId, 'delete', { name: set.name, sizes: sizes.length }, undefined);
  });
  cache.invalidate(TAGS.catalog);
  res.status(204).end();
});

/* ------------------------------ size charts ------------------------------ */

const ChartBody = z.object({
  name: z.string().trim().min(1).max(120),
  table: z.object({
    columns: z.array(z.string().max(40)).min(1).max(10),
    rows: z.array(z.object({ size: z.string().max(20), values: z.array(z.string().max(20)) })).min(1).max(40),
  }),
  notes: z.string().max(2000).nullable().optional(),
});

export const sizeChartsRouter = Router();
sizeChartsRouter.use(catalogAccess);

sizeChartsRouter.get('/', async (_req, res) => {
  res.json({ items: await db.selectFrom('size_charts').selectAll().orderBy('name').execute() });
});

sizeChartsRouter.post('/', async (req, res) => {
  const b = parse(ChartBody, req.body);
  try {
    const r = await db.insertInto('size_charts').values({ name: b.name, table_json: JSON.stringify(b.table), notes: b.notes ?? null }).executeTakeFirstOrThrow();
    await logActivity(db, actorFrom(req), 'size_chart', Number(r.insertId), 'create', undefined, b);
    res.status(201).json(await db.selectFrom('size_charts').selectAll().where('id', '=', Number(r.insertId)).executeTakeFirstOrThrow());
  } catch (e) {
    if (isDuplicateKey(e)) throw conflict('A chart with this name already exists.', 'name_taken');
    throw e;
  }
});

sizeChartsRouter.patch('/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(patchOf(ChartBody), req.body);
  const set: Record<string, unknown> = { updated_at: new Date() };
  if (b.name !== undefined) set.name = b.name;
  if (b.table !== undefined) set.table_json = JSON.stringify(b.table);
  if (b.notes !== undefined) set.notes = b.notes;
  const before = await db.selectFrom('size_charts').select(['name', 'table_json', 'notes']).where('id', '=', id).executeTakeFirst();
  if (!before) throw notFound('Size chart');
  await db.updateTable('size_charts').set(set).where('id', '=', id).execute();
  await logActivity(db, actorFrom(req), 'size_chart', id, 'update', before, b);
  cache.invalidate(TAGS.catalog);
  res.json(await db.selectFrom('size_charts').selectAll().where('id', '=', id).executeTakeFirstOrThrow());
});

sizeChartsRouter.delete('/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  await withTx(async (trx) => {
    const before = await trx.selectFrom('size_charts').select(['id', 'name']).where('id', '=', id).forUpdate().executeTakeFirst();
    if (!before) throw notFound('Size chart');
    const products = Number((await trx.selectFrom('products').select((eb) => eb.fn.countAll<number>().as('n')).where('size_chart_id', '=', id).executeTakeFirstOrThrow()).n);
    if (products) throw conflict(`${products} ${products === 1 ? 'product shows' : 'products show'} the size chart “${before.name}”. Turn its size guide off or pick another chart first.`, 'size_chart_in_use', { products });
    await trx.deleteFrom('size_charts').where('id', '=', id).execute();
    await logActivity(trx, actorFrom(req), 'size_chart', id, 'delete', { name: before.name }, undefined);
  });
  cache.invalidate(TAGS.catalog);
  res.status(204).end();
});

export { sql };
