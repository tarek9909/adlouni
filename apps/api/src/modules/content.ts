import { Router } from 'express';
import { sql } from 'kysely';
import multer from 'multer';
import { z } from 'zod';
import { db, isDuplicateKey, withTx } from '../db/index.ts';
import { actorFrom, logActivity } from '../lib/audit.ts';
import { cache, TAGS } from '../lib/cache.ts';
import { conflict, notFound, parse, patchOf, unprocessable } from '../lib/errors.ts';
import { imageKeys, imageUrls, processImage } from '../lib/images.ts';
import { processPhoto } from '../lib/image-queue.ts';
import { checkFullList, positions } from '../lib/sort-order.ts';
import { saveSettings, getSettings, SettingsSchema } from '../lib/settings.ts';
import { storage } from '../lib/storage.ts';
import { decodeCursor, encodeCursor } from '../lib/util.ts';
import { requireArea, requirePermission } from '../middleware/core.ts';

const Id = z.coerce.number().int().positive();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });

/* ------------------------------ home slides ----------------------------- */

const SlideBody = z.object({
  /** carousel: the slides at the top of the home page; banner: a full-width lifestyle photo between sections */
  placement: z.enum(['carousel', 'banner']).optional(),
  title: z.string().trim().min(1).max(160),
  text: z.string().trim().max(400).nullable().optional(),
  buttonText: z.string().trim().max(60).nullable().optional(),
  linkUrl: z.string().trim().max(400).nullable().optional(),
  promotionId: z.coerce.number().int().positive().nullable().optional(),
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional(),
  isActive: z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]).optional(),
});

export const contentRouter = Router();

contentRouter.get('/home-slides', requireArea('content'), async (_req, res) => {
  const rows = await db.selectFrom('home_slides').selectAll().orderBy('sort_order').execute();
  res.json({ items: rows.map((r) => ({ ...r, is_active: Boolean(r.is_active), image: imageUrls(r.image_key) })) });
});

contentRouter.post('/home-slides', requirePermission('content', 'edit'), upload.single('image'), async (req, res) => {
  const b = parse(SlideBody, req.body);
  if (!req.file) throw unprocessable('image_required', 'Add a picture for the slide.');
  const file = req.file;
  const img = await processPhoto(file.buffer, 'slides');
  try {
    const r = await db.transaction().execute(async (trx) => {
      const max = await trx.selectFrom('home_slides').select((eb) => eb.fn.max('sort_order').as('m')).executeTakeFirst();
      const ins = await trx
        .insertInto('home_slides')
        .values({
          image_key: img.baseKey,
          placement: b.placement ?? 'carousel',
          title: b.title,
          text: b.text ?? null,
          button_text: b.buttonText ?? null,
          link_url: b.linkUrl ?? null,
          promotion_id: b.promotionId ?? null,
          starts_at: b.startsAt ?? null,
          ends_at: b.endsAt ?? null,
          is_active: b.isActive === false ? 0 : 1,
          sort_order: Number(max?.m ?? 0) + 1,
        })
        .executeTakeFirstOrThrow();
      await logActivity(trx, actorFrom(req), 'home_slide', Number(ins.insertId), 'create', undefined, b);
      return Number(ins.insertId);
    });
    cache.invalidate(TAGS.content);
    const slide = await db.selectFrom('home_slides').selectAll().where('id', '=', r).executeTakeFirstOrThrow();
    res.status(201).json({ ...slide, is_active: Boolean(slide.is_active) });
  } catch (e) {
    await storage.remove(imageKeys(img.baseKey));
    throw e;
  }
});

contentRouter.patch('/home-slides/:id', requirePermission('content', 'edit'), upload.single('image'), async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(patchOf(SlideBody), req.body);
  const before = await db.selectFrom('home_slides').selectAll().where('id', '=', id).executeTakeFirst();
  if (!before) throw notFound('Slide');
  const file = req.file;
  const img = file ? await processPhoto(file.buffer, 'slides') : null;
  const set: Record<string, unknown> = { updated_at: new Date() };
  if (img) set.image_key = img.baseKey;
  if (b.placement !== undefined) set.placement = b.placement;
  if (b.title !== undefined) set.title = b.title;
  if (b.text !== undefined) set.text = b.text;
  if (b.buttonText !== undefined) set.button_text = b.buttonText;
  if (b.linkUrl !== undefined) set.link_url = b.linkUrl;
  if (b.promotionId !== undefined) set.promotion_id = b.promotionId;
  if (b.startsAt !== undefined) set.starts_at = b.startsAt;
  if (b.endsAt !== undefined) set.ends_at = b.endsAt;
  if (b.isActive !== undefined) set.is_active = b.isActive ? 1 : 0;
  await db.updateTable('home_slides').set(set).where('id', '=', id).execute();
  if (img) await storage.remove(imageKeys(before.image_key));
  await logActivity(db, actorFrom(req), 'home_slide', id, 'update', undefined, b);
  cache.invalidate(TAGS.content);
  // deleted by someone else in the meantime: a 404, not a crash (found by the speed benchmark)
  const slide = await db.selectFrom('home_slides').selectAll().where('id', '=', id).executeTakeFirst();
  if (!slide) throw notFound('Slide');
  res.json({ ...slide, is_active: Boolean(slide.is_active) });
});

contentRouter.delete('/home-slides/:id', requirePermission('content', 'edit'), async (req, res) => {
  const id = parse(Id, req.params.id);
  const s = await db.selectFrom('home_slides').select('image_key').where('id', '=', id).executeTakeFirst();
  if (!s) throw notFound('Slide');
  await db.deleteFrom('home_slides').where('id', '=', id).execute();
  await storage.remove(imageKeys(s.image_key));
  await logActivity(db, actorFrom(req), 'home_slide', id, 'delete');
  cache.invalidate(TAGS.content);
  res.status(204).end();
});

contentRouter.put('/home-slides/order', requirePermission('content', 'edit'), async (req, res) => {
  // with a placement, ids is the full list of that placement (the carousel and the banners are ordered apart)
  const { ids, placement } = parse(z.object({ ids: z.array(z.number().int().positive()).min(1).max(50), placement: z.enum(['carousel', 'banner']).optional() }), req.body);
  await withTx(async (trx) => {
    let q = trx.selectFrom('home_slides').select('id');
    if (placement) q = q.where('placement', '=', placement);
    const all = await q.forUpdate().execute();
    checkFullList(all.map((r) => r.id), ids, 'slide');
    await trx.updateTable('home_slides').set({ sort_order: positions(ids) }).where('id', 'in', ids).execute();
    await logActivity(trx, actorFrom(req), 'home_slide', null, 'reorder', undefined, ids);
  });
  cache.invalidate(TAGS.content);
  res.status(204).end();
});

/* ------------------------------ info pages ------------------------------ */

const PageBody = z.object({
  slug: z.string().trim().regex(/^[a-z0-9-]{2,80}$/),
  title: z.string().trim().min(1).max(160),
  bodyMarkdown: z.string().max(200_000),
});

contentRouter.get('/pages', requireArea('content'), async (_req, res) => {
  // has_placeholder: the text still holds "[Write your ...]" (the store leaves such a page out until it is written)
  const rows = await db.selectFrom('pages').select(['id', 'slug', 'title', 'updated_at', sql<number>`body_markdown LIKE '%[Write%'`.as('has_placeholder')]).orderBy('title').execute();
  res.json({ items: rows.map((r) => ({ ...r, has_placeholder: Boolean(r.has_placeholder) })) });
});

contentRouter.get('/pages/:id', requireArea('content'), async (req, res) => {
  const p = await db.selectFrom('pages').selectAll().where('id', '=', parse(Id, req.params.id)).executeTakeFirst();
  if (!p) throw notFound('Page');
  res.json(p);
});

contentRouter.post('/pages', requirePermission('content', 'edit'), async (req, res) => {
  const b = parse(PageBody, req.body);
  try {
    const r = await db.insertInto('pages').values({ slug: b.slug, title: b.title, body_markdown: b.bodyMarkdown }).executeTakeFirstOrThrow();
    await logActivity(db, actorFrom(req), 'page', Number(r.insertId), 'create', undefined, { slug: b.slug });
    cache.invalidate(TAGS.content);
    res.status(201).json(await db.selectFrom('pages').selectAll().where('id', '=', Number(r.insertId)).executeTakeFirstOrThrow());
  } catch (e) {
    if (isDuplicateKey(e, 'uq_pages_slug')) throw conflict('A page with this address already exists.', 'slug_taken');
    throw e;
  }
});

contentRouter.patch('/pages/:id', requirePermission('content', 'edit'), async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(patchOf(PageBody), req.body);
  const set: Record<string, unknown> = { updated_at: new Date() };
  if (b.slug !== undefined) set.slug = b.slug;
  if (b.title !== undefined) set.title = b.title;
  if (b.bodyMarkdown !== undefined) set.body_markdown = b.bodyMarkdown;
  const before = await db.selectFrom('pages').select(['slug', 'title', 'body_markdown']).where('id', '=', id).executeTakeFirst();
  if (!before) throw notFound('Page');
  try {
    await db.updateTable('pages').set(set).where('id', '=', id).execute();
  } catch (e) {
    if (isDuplicateKey(e, 'uq_pages_slug')) throw conflict('A page with this address already exists.', 'slug_taken');
    throw e;
  }
  await logActivity(db, actorFrom(req), 'page', id, 'update', { slug: before.slug, title: before.title, bodyMarkdown: before.body_markdown }, b);
  cache.invalidate(TAGS.content);
  // deleted by someone else in the meantime: a 404, not a crash (found by the speed benchmark)
  const page = await db.selectFrom('pages').selectAll().where('id', '=', id).executeTakeFirst();
  if (!page) throw notFound('Page');
  res.json(page);
});

contentRouter.delete('/pages/:id', requirePermission('content', 'edit'), async (req, res) => {
  const id = parse(Id, req.params.id);
  const before = await db.selectFrom('pages').select(['slug', 'title', 'body_markdown']).where('id', '=', id).executeTakeFirst();
  if (!before) throw notFound('Page');
  await db.deleteFrom('pages').where('id', '=', id).execute();
  await logActivity(db, actorFrom(req), 'page', id, 'delete', { slug: before.slug, title: before.title, bodyMarkdown: before.body_markdown });
  cache.invalidate(TAGS.content);
  res.status(204).end();
});

/* -------------------- home page sections (store restyle) ------------------ */

/**
 * The home page's chosen sections (docs/store-restyle-plan.md, D5): the banner film, the Piece of
 * the week and the category spotlight. Kept in settings.home, but edited by anyone who may edit
 * content (the rest of the settings are the owner's). Empty choices are picked automatically.
 */
async function homeSections() {
  const { home } = await getSettings();
  const pid = home.pieceOfWeek?.productId;
  const ids = [...(pid ? [pid] : []), ...(home.spotlight?.productIds ?? [])];
  const products = ids.length
    ? await db
        .selectFrom('products as p')
        .select(['p.id', 'p.title', 'p.status'])
        .select((eb) => eb.selectFrom('photos as ph').select('ph.storage_key').whereRef('ph.product_id', '=', 'p.id').orderBy('ph.is_cover', 'desc').orderBy('ph.sort_order').limit(1).as('cover_key'))
        .where('p.id', 'in', ids)
        .execute()
    : [];
  const colours = pid ? await db.selectFrom('colours').select(['id', 'name', 'hex']).where('product_id', '=', pid).orderBy('sort_order').execute() : [];
  const view = (id: number) => {
    const p = products.find((x) => x.id === id);
    return p ? { id: p.id, title: p.title, status: p.status, cover: p.cover_key ? imageUrls(p.cover_key).small : null } : { id, title: 'Deleted product', status: 'deleted', cover: null };
  };
  return {
    heroVideo: home.heroVideo,
    pieceOfWeek: home.pieceOfWeek ? { product: view(home.pieceOfWeek.productId), colourId: home.pieceOfWeek.colourId, colours } : null,
    spotlight: home.spotlight ? { categoryId: home.spotlight.categoryId, products: home.spotlight.productIds.map(view) } : null,
  };
}

contentRouter.get('/home-sections', requireArea('content'), async (_req, res) => {
  res.json(await homeSections());
});

contentRouter.patch('/home-sections', requirePermission('content', 'edit'), async (req, res) => {
  // patchOf leaves out the fields not sent (a plain .partial() would fill them with their defaults)
  const b = parse(patchOf(SettingsSchema.shape.home.unwrap()), req.body);
  const { home } = await getSettings();
  const next = { ...home, ...b };
  if (next.pieceOfWeek) {
    const { productId, colourId } = next.pieceOfWeek;
    if (!(await db.selectFrom('products').select('id').where('id', '=', productId).executeTakeFirst())) throw notFound('Product');
    if (colourId && !(await db.selectFrom('colours').select('id').where('id', '=', colourId).where('product_id', '=', productId).executeTakeFirst()))
      throw unprocessable('bad_colour', 'That colour is not one of the product’s colours.');
  }
  if (next.spotlight) {
    if (!(await db.selectFrom('categories').select('id').where('id', '=', next.spotlight.categoryId).executeTakeFirst())) throw notFound('Category');
    const ids = [...new Set(next.spotlight.productIds)];
    if (ids.length) {
      const found = await db.selectFrom('products').select('id').where('id', 'in', ids).execute();
      if (found.length !== ids.length) throw notFound('Product');
    }
    next.spotlight = { ...next.spotlight, productIds: ids };
  }
  await withTx(async (trx) => {
    await saveSettings(trx, { home: next }, req.staff!.id);
    await logActivity(trx, actorFrom(req), 'settings', null, 'home_sections', { home }, { home: next });
  });
  cache.invalidate(TAGS.settings);
  res.json(await homeSections());
});

/* ------------------------- settings (owner only) ------------------------- */

contentRouter.get('/settings', requirePermission('owner'), async (_req, res) => {
  res.json(await getSettings());
});

contentRouter.patch('/settings', requirePermission('owner'), async (req, res) => {
  const patch = parse(patchOf(SettingsSchema), req.body);
  await withTx(async (trx) => {
    await saveSettings(trx, patch, req.staff!.id);
    await logActivity(trx, actorFrom(req), 'settings', null, 'update', undefined, patch);
  });
  cache.invalidate(TAGS.settings);
  res.json(await getSettings());
});

/* ----------------------------- delivery areas ---------------------------- */

const AreaBody = z.object({ name: z.string().trim().min(1).max(120), feeCents: z.number().int().min(0).max(1_000_000), isActive: z.boolean().default(true) });

export const deliveryRouter = Router();
deliveryRouter.use(requireArea('delivery'));

const areaOut = <T extends { is_active: number | boolean }>(r: T) => ({ ...r, is_active: Boolean(r.is_active) });

deliveryRouter.get('/', async (_req, res) => {
  const rows = await db.selectFrom('delivery_areas').selectAll().orderBy('sort_order').orderBy('name').execute();
  res.json({ items: rows.map(areaOut) });
});

deliveryRouter.post('/', async (req, res) => {
  const b = parse(AreaBody, req.body);
  try {
    // a new area goes to the end of the list (it used to get 0 and jump to the top)
    const max = await db.selectFrom('delivery_areas').select((eb) => eb.fn.max('sort_order').as('m')).executeTakeFirst();
    const r = await db.insertInto('delivery_areas').values({ name: b.name, fee_cents: b.feeCents, is_active: b.isActive ? 1 : 0, sort_order: Number(max?.m ?? 0) + 1 }).executeTakeFirstOrThrow();
    await logActivity(db, actorFrom(req), 'delivery_area', Number(r.insertId), 'create', undefined, b);
    cache.invalidate(TAGS.delivery);
    res.status(201).json(areaOut(await db.selectFrom('delivery_areas').selectAll().where('id', '=', Number(r.insertId)).executeTakeFirstOrThrow()));
  } catch (e) {
    if (isDuplicateKey(e)) throw conflict('An area with this name already exists.', 'name_taken');
    throw e;
  }
});

deliveryRouter.patch('/:id', async (req, res) => {
  const id = parse(Id, req.params.id);
  const b = parse(patchOf(AreaBody), req.body);
  const set: Record<string, unknown> = { updated_at: new Date() };
  if (b.name !== undefined) set.name = b.name;
  if (b.feeCents !== undefined) set.fee_cents = b.feeCents;
  if (b.isActive !== undefined) set.is_active = b.isActive ? 1 : 0;
  const before = await db.selectFrom('delivery_areas').select(['name', 'fee_cents', 'is_active']).where('id', '=', id).executeTakeFirst();
  if (!before) throw notFound('Delivery area');
  await db.updateTable('delivery_areas').set(set).where('id', '=', id).execute();
  await logActivity(db, actorFrom(req), 'delivery_area', id, 'update', { name: before.name, feeCents: before.fee_cents, isActive: Boolean(before.is_active) }, b);
  cache.invalidate(TAGS.delivery);
  res.json(areaOut(await db.selectFrom('delivery_areas').selectAll().where('id', '=', id).executeTakeFirstOrThrow()));
});

deliveryRouter.put('/order', async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(z.number().int().positive()).min(1).max(200) }), req.body);
  await withTx(async (trx) => {
    const all = await trx.selectFrom('delivery_areas').select('id').forUpdate().execute();
    checkFullList(all.map((r) => r.id), ids, 'delivery area');
    await trx.updateTable('delivery_areas').set({ sort_order: positions(ids) }).where('id', 'in', ids).execute();
    await logActivity(trx, actorFrom(req), 'delivery_area', null, 'reorder', undefined, ids);
  });
  cache.invalidate(TAGS.delivery);
  res.status(204).end();
});

/* ------------------------ activity log (owner only) ----------------------- */

export const activityRouter = Router();
activityRouter.use(requirePermission('owner'));

activityRouter.get('/', async (req, res) => {
  const f = parse(
    z.object({
      entity: z.string().max(40).optional(),
      entityId: z.coerce.number().int().positive().optional(),
      actor: z.coerce.number().int().positive().optional(),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      cursor: z.string().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
    req.query,
  );
  let q = db
    .selectFrom('activity_log as a')
    .leftJoin('staff as s', 's.id', 'a.actor_staff_id')
    .leftJoin('staff as b', 'b.id', 'a.on_behalf_of_staff_id')
    .select(['a.id', 'a.actor_type', 'a.actor_staff_id', 's.name as actor_name', 'a.on_behalf_of_staff_id', 'b.name as on_behalf_of_name', 'a.entity', 'a.entity_id', 'a.action', 'a.before_json', 'a.after_json', 'a.request_id', 'a.created_at'])
    .orderBy('a.id', 'desc')
    .limit(f.limit + 1);
  if (f.entity) q = q.where('a.entity', '=', f.entity);
  if (f.entityId) q = q.where('a.entity_id', '=', f.entityId);
  // a person's own changes and the ones the assistant made for them
  if (f.actor) q = q.where((eb) => eb.or([eb('a.actor_staff_id', '=', f.actor!), eb('a.on_behalf_of_staff_id', '=', f.actor!)]));
  if (f.from) q = q.where('a.created_at', '>=', f.from);
  if (f.to) q = q.where('a.created_at', '<', f.to);
  const cur = decodeCursor<{ id: number }>(f.cursor);
  if (cur) q = q.where('a.id', '<', cur.id);
  const rows = await q.execute();
  const more = rows.length > f.limit;
  const items = rows.slice(0, f.limit);
  res.json({ items, nextCursor: more ? encodeCursor({ id: items[items.length - 1]!.id }) : null });
});
