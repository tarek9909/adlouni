import { Router, type Request } from 'express';
import { sql } from 'kysely';
import multer from 'multer';
import { z } from 'zod';
import { db, isDuplicateKey, withTx } from '../db/index.ts';
import { actorFrom, logActivity } from '../lib/audit.ts';
import { cache, TAGS } from '../lib/cache.ts';
import { badRequest, conflict, notFound, parse, patchOf, unprocessable } from '../lib/errors.ts';
import { HomeObject, LINK_HELP, MEDIA_SLOTS, normalizeLink, type Home, type ImageRef, type MediaSlot, type VideoRef } from '../lib/home-settings.ts';
import { imageKeys, imageUrls } from '../lib/images.ts';
import { processPhoto } from '../lib/image-queue.ts';
import { checkFullList, positions } from '../lib/sort-order.ts';
import { saveSettings, getSettings, SettingsSchema } from '../lib/settings.ts';
import { storage } from '../lib/storage.ts';
import { decodeCursor, encodeCursor, randomString } from '../lib/util.ts';
import { categoryFamily, lockHome, resolvePieceOfWeek, resolveSpotlight, slideSale, slideState, spotCategories } from '../services/home.ts';
import { requireArea, requirePermission } from '../middleware/core.ts';

const Id = z.coerce.number().int().positive();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });

/* ------------------------------ home slides ----------------------------- */

/** A slide's button link: a store path, https://, wa.me, tel: or mailto: (cleaned like the home page's links; audit P6.11). */
const slideLink = z
  .string()
  .trim()
  .max(400)
  .nullable()
  .optional()
  .transform((v, ctx) => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    const n = normalizeLink(v);
    if (n === null) ctx.addIssue({ code: 'custom', message: LINK_HELP });
    return n ?? v;
  });
const bool = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);

const SlideBody = z.object({
  /** carousel: the slides at the top of the home page; banner: a full-width lifestyle photo between sections */
  placement: z.enum(['carousel', 'banner']).optional(),
  title: z.string().trim().min(1).max(160),
  text: z.string().trim().max(400).nullable().optional(),
  buttonText: z.string().trim().max(60).nullable().optional(),
  linkUrl: slideLink,
  /** a second, outlined button (for example "Our story") */
  secondButtonText: z.string().trim().max(60).nullable().optional(),
  secondButtonUrl: slideLink,
  promotionId: z.coerce.number().int().positive().nullable().optional(),
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional(),
  isActive: bool.optional(),
  /** keep showing the slide after its linked promotion has ended (otherwise it hides itself) */
  keepAfterSale: bool.optional(),
});

export const contentRouter = Router();

const slideOut = <T extends { is_active: number | boolean; keep_after_sale?: number | boolean }>(r: T): Omit<T, 'is_active' | 'keep_after_sale'> & { is_active: boolean; keep_after_sale: boolean } => ({ ...r, is_active: Boolean(r.is_active), keep_after_sale: Boolean(r.keep_after_sale) });

contentRouter.get('/home-slides', requireArea('content'), async (_req, res) => {
  const rows = await db
    .selectFrom('home_slides as h')
    .leftJoin('promotions as p', 'p.id', 'h.promotion_id')
    .selectAll('h')
    .select(['p.starts_at as promo_starts_at', 'p.ends_at as promo_ends_at', 'p.is_paused as promo_paused', 'p.name as promotion_name'])
    .orderBy('h.sort_order')
    .execute();
  const now = new Date();
  // `state` is what the store does with the slide right now, worked out by the same rule the store uses
  res.json({
    items: rows.map(({ promo_starts_at, promo_ends_at, promo_paused, ...r }) => {
      const sale = { promotion_id: r.promotion_id, promo_starts_at, promo_ends_at, promo_paused };
      return { ...slideOut(r), state: slideState({ ...r, ...sale }, now), sale_state: slideSale(sale, now), image: imageUrls(r.image_key) };
    }),
  });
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
          second_button_text: b.secondButtonText || null,
          second_button_url: b.secondButtonUrl || null,
          promotion_id: b.promotionId ?? null,
          keep_after_sale: b.keepAfterSale ? 1 : 0,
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
    res.status(201).json(slideOut(slide));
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
  if (b.secondButtonText !== undefined) set.second_button_text = b.secondButtonText || null;
  if (b.secondButtonUrl !== undefined) set.second_button_url = b.secondButtonUrl || null;
  if (b.promotionId !== undefined) set.promotion_id = b.promotionId;
  if (b.keepAfterSale !== undefined) set.keep_after_sale = b.keepAfterSale ? 1 : 0;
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
  res.json(slideOut(slide));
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

/* ---------------------- home page (docs/home-dynamic-plan.md) ---------------------- */

/**
 * Everything on the store's home page, kept in settings.home. Edited by anyone who may edit
 * content (the rest of the settings are the owner's). Photos and the video are uploaded into
 * named slots; the texts and choices are saved with PATCH.
 */
const productView = async (ids: number[]) => {
  const rows = ids.length
    ? await db
        .selectFrom('products as p')
        .select(['p.id', 'p.title', 'p.status'])
        .select((eb) => eb.selectFrom('photos as ph').select('ph.storage_key').whereRef('ph.product_id', '=', 'p.id').orderBy('ph.is_cover', 'desc').orderBy('ph.sort_order').limit(1).as('cover_key'))
        .select(sql<number>`EXISTS (SELECT 1 FROM stock s WHERE s.product_id = p.id AND s.available > 0)`.as('in_stock'))
        .where('p.id', 'in', ids)
        .execute()
    : [];
  return (id: number) => {
    const p = rows.find((x) => x.id === id);
    return p
      ? { id: p.id, title: p.title, status: p.status, inStock: Boolean(Number(p.in_stock)), cover: p.cover_key ? imageUrls(p.cover_key).small : null }
      : { id, title: 'Deleted product', status: 'deleted', inStock: false, cover: null };
  };
};

const imageView = (ref: ImageRef | null) => (ref ? { ...ref, url: imageUrls(ref.key).medium } : null);

async function homeView() {
  const s = await getSettings();
  const home = s.home;
  const w = home.pieceOfWeek;
  const spot = home.spotlight;
  // references to things deleted since (a colour, a category, a worn photo) are read as "none" (audit P6.2)
  const [colours, catRow] = await Promise.all([
    w.productId ? db.selectFrom('colours').select(['id', 'name', 'hex']).where('product_id', '=', w.productId).orderBy('sort_order').execute() : Promise.resolve([]),
    spot.categoryId !== null ? db.selectFrom('categories').select(['id', 'is_visible']).where('id', '=', spot.categoryId).executeTakeFirst() : Promise.resolve(undefined),
  ]);
  const view = await productView([...(w.productId ? [w.productId] : []), ...spot.productIds]);
  const colourId = w.colourId && colours.some((c) => c.id === w.colourId) ? w.colourId : null;
  // what the store shows this week, whichever mode is on
  const pick = await resolvePieceOfWeek();
  const pickRow = pick
    ? await db
        .selectFrom('products as p')
        .leftJoin('colours as c', (j) => j.onRef('c.product_id', '=', 'p.id').on('c.id', '=', pick.colourId ?? 0))
        .select(['p.id', 'p.title', 'c.name as colour'])
        .where('p.id', '=', pick.productId)
        .executeTakeFirst()
    : undefined;
  const looks = home.lookbook.photoIds.length
    ? await db
        .selectFrom('photos as ph')
        .innerJoin('products as p', 'p.id', 'ph.product_id')
        .select(['ph.id', 'ph.storage_key', 'p.title', 'p.status'])
        .where('ph.id', 'in', home.lookbook.photoIds)
        .where('ph.kind', '=', 'lifestyle')
        .execute()
    : [];
  const spotNow = await resolveSpotlight(home);
  return {
    ...home,
    hero: { ...home.hero, video: home.hero.video ? { ...home.hero.video, url: storage.url(home.hero.video.key) } : null, poster: imageView(home.hero.poster) },
    band: { ...home.band, lead: s.topBarText },
    pieceOfWeek: {
      ...w,
      colourId,
      photo: imageView(w.photo),
      product: w.productId ? view(w.productId) : null,
      colours,
      current: pick && pickRow ? { productId: pickRow.id, title: pickRow.title, colour: pickRow.colour ?? null, source: pick.source } : null,
    },
    spotlight: {
      ...spot,
      categoryId: catRow ? spot.categoryId : null,
      photo: imageView(spot.photo),
      products: spot.productIds.map(view),
      // what the store shows now: the category, how many pieces it has, and whether it is the owner's choice
      current: spotNow ? { categoryId: spotNow.categoryId, name: spotNow.name, count: spotNow.count, source: spotNow.source } : null,
    },
    story: { ...home.story, photo1: imageView(home.story.photo1), photo2: imageView(home.story.photo2) },
    statement: { ...home.statement, pill1: imageView(home.statement.pill1), pill2: imageView(home.statement.pill2) },
    lookbook: {
      ...home.lookbook,
      // a photo that was deleted, or is no longer marked worn, is left out
      photoIds: home.lookbook.photoIds.filter((id) => looks.some((x) => x.id === id)),
      photos: home.lookbook.photoIds.flatMap((id) => {
        const l = looks.find((x) => x.id === id);
        return l ? [{ id: l.id, url: imageUrls(l.storage_key).small, title: l.title, status: l.status }] : [];
      }),
    },
    branches: s.branches.length,
    storeName: s.store.name,
    // the wording the store shipped with, for "Reset to the original wording"
    defaults: HomeObject.parse({}),
  };
}

contentRouter.get('/home-sections', requireArea('content'), async (_req, res) => {
  res.json(await homeView());
});

/** Worn-by-a-model photos the lookbook may show, newest first. */
contentRouter.get('/home-sections/lookbook-photos', requireArea('content'), async (_req, res) => {
  const rows = await db
    .selectFrom('photos as ph')
    .innerJoin('products as p', 'p.id', 'ph.product_id')
    .select(['ph.id', 'ph.storage_key', 'p.id as product_id', 'p.title', 'p.status'])
    .where('ph.kind', '=', 'lifestyle')
    .orderBy('ph.id', 'desc')
    .limit(300)
    .execute();
  res.json({ items: rows.map((r) => ({ id: r.id, url: imageUrls(r.storage_key).small, productId: r.product_id, title: r.title, status: r.status })) });
});

/*
 * Short read-only lists for the pickers on the Home page screen, open to anyone with content access,
 * so an editor who cannot open Categories, Products or Promotions can still use them (audit P6.3).
 */
contentRouter.get('/home-sections/categories-brief', requireArea('content'), async (_req, res) => {
  const rows = await db
    .selectFrom('categories as c')
    .select(['c.id', 'c.parent_id', 'c.name', 'c.is_visible', 'c.image_key'])
    .select(
      sql<number>`(SELECT COUNT(*) FROM products p WHERE p.status = 'published'
        AND (p.category_id = c.id OR p.category_id IN (SELECT k.id FROM categories k WHERE k.parent_id = c.id)))`.as('published'),
    )
    .orderBy('c.sort_order')
    .orderBy('c.id')
    .execute();
  const inStock = new Map((await spotCategories()).map((c) => [c.id, c.inStock]));
  res.json({
    items: rows.map((r) => ({ id: r.id, parentId: r.parent_id, name: r.name, isVisible: Boolean(r.is_visible), hasPhoto: !!r.image_key, published: Number(r.published), inStock: inStock.get(r.id) ?? null })),
  });
});

const BriefQuery = z.object({ q: z.string().trim().max(100).optional(), categoryId: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(50).default(20) });

/** Published products to choose from, newest first; `categoryId` limits them to that category and its sub-categories. */
contentRouter.get('/home-sections/products-search', requireArea('content'), async (req, res) => {
  const f = parse(BriefQuery, req.query);
  let q = db
    .selectFrom('products as p')
    .innerJoin('categories as c', 'c.id', 'p.category_id')
    .select(['p.id', 'p.title', 'p.price_cents', 'p.status', 'p.category_id', 'c.name as category'])
    .select((eb) => [
      eb.selectFrom('stock as s').select((e) => e.fn.coalesce(e.fn.sum<number>('s.available'), e.lit(0)).as('t')).whereRef('s.product_id', '=', 'p.id').as('stock_available'),
      eb.selectFrom('photos as ph').select('ph.storage_key').whereRef('ph.product_id', '=', 'p.id').orderBy('ph.is_cover', 'desc').orderBy('ph.sort_order').limit(1).as('cover_key'),
    ])
    .where('p.status', '=', 'published')
    .orderBy('p.id', 'desc')
    .limit(f.limit);
  if (f.q) q = q.where((eb) => eb.or([eb('p.title', 'like', `%${f.q}%`), eb('p.slug', 'like', `%${f.q}%`)]));
  if (f.categoryId) q = q.where('p.category_id', 'in', await categoryFamily(f.categoryId));
  const rows = await q.execute();
  res.json({ items: rows.map(({ cover_key, ...r }) => ({ ...r, stock_available: Number(r.stock_available ?? 0), cover: cover_key ? imageUrls(cover_key).small : null })) });
});

/** Promotions that are running, scheduled or paused (and ended ones, marked) for the slide countdown picker. */
contentRouter.get('/home-sections/promotions-brief', requireArea('content'), async (_req, res) => {
  const rows = await db
    .selectFrom('promotions')
    .select(['id', 'name', 'starts_at', 'ends_at'])
    .select(
      sql<'paused' | 'scheduled' | 'ended' | 'running'>`CASE
        WHEN promotions.is_paused = 1 THEN 'paused'
        WHEN promotions.starts_at > NOW(3) THEN 'scheduled'
        WHEN promotions.ends_at IS NOT NULL AND promotions.ends_at <= NOW(3) THEN 'ended'
        ELSE 'running' END`.as('status'),
    )
    .orderBy('starts_at', 'desc')
    .limit(100)
    .execute();
  res.json({ items: rows });
});

const HomePatch = patchOf(HomeObject);

contentRouter.patch('/home-sections', requirePermission('content', 'edit'), async (req, res) => {
  const body: Record<string, unknown> = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? { ...req.body } : {};
  // photos and the video change through their upload slots only; a save may update their descriptions
  const alts: Partial<Record<MediaSlot, string>> = {};
  for (const [slot, [sec, field]] of Object.entries(MEDIA_SLOTS) as [MediaSlot, readonly [string, string]][]) {
    const part = body[sec];
    if (!part || typeof part !== 'object' || Array.isArray(part) || !(field in part)) continue;
    const copy = { ...(part as Record<string, unknown>) };
    const media = copy[field];
    if (media && typeof media === 'object' && typeof (media as { alt?: unknown }).alt === 'string') alts[slot] = parse(z.string().trim().max(200), (media as { alt: string }).alt);
    delete copy[field];
    body[sec] = copy;
  }
  // the band's first message is the store's top bar text
  let lead: string | undefined;
  if (body.band && typeof body.band === 'object' && 'lead' in (body.band as object)) {
    const { lead: l, ...rest } = body.band as Record<string, unknown>;
    lead = parse(z.string().trim().max(160), l ?? '');
    body.band = rest;
  }
  const b = parse(HomePatch, body);
  // read, merge and write under a lock on the home row, so two editors saving at once both keep their changes (audit P6.12)
  await withTx(async (trx) => {
    const s = await lockHome(trx);
    const home = s.home;
    const next: Home = { ...home, ...b };
    for (const [slot, [sec, field]] of Object.entries(MEDIA_SLOTS) as [MediaSlot, readonly [keyof Home, string]][]) {
      const was = (home[sec] as Record<string, unknown>)[field] as ImageRef | VideoRef | null;
      const keep = was && alts[slot] !== undefined && 'alt' in was ? { ...was, alt: alts[slot] } : was;
      next[sec] = { ...(next[sec] as object), [field]: keep } as never;
    }

    // only the fields sent are checked: a colour or category deleted since does not block saving something else (audit P6.2)
    if (b.pieceOfWeek) {
      const w = next.pieceOfWeek;
      if (w.mode === 'chosen' && !w.productId) throw unprocessable('choose_product', 'Choose the product for the Piece of the week.');
      if (w.productId) {
        if (!(await trx.selectFrom('products').select('id').where('id', '=', w.productId).executeTakeFirst())) throw notFound('Product');
        if (w.colourId && !(await trx.selectFrom('colours').select('id').where('id', '=', w.colourId).where('product_id', '=', w.productId).executeTakeFirst()))
          throw unprocessable('bad_colour', 'That colour is not one of the product’s colours.');
      } else next.pieceOfWeek = { ...w, colourId: null };
    }
    if (b.spotlight) {
      const sp = next.spotlight;
      if (sp.categoryId !== null && !(await trx.selectFrom('categories').select('id').where('id', '=', sp.categoryId).executeTakeFirst())) throw notFound('Category');
      const ids = sp.categoryId === null ? [] : [...new Set(sp.productIds)];
      if (ids.length) {
        // the pieces must be products of the category or one of its sub-categories (audit P6.6)
        const family = await categoryFamily(sp.categoryId!, trx);
        const found = await trx.selectFrom('products').select(['id', 'category_id']).where('id', 'in', ids).execute();
        if (found.length !== ids.length) throw notFound('Product');
        if (found.some((p) => !family.includes(p.category_id))) throw unprocessable('piece_outside_category', 'Only pieces of the chosen category (or its sub-categories) can be in the Spotlight.');
      }
      next.spotlight = { ...sp, productIds: ids };
    }
    if (b.lookbook) {
      const ids = [...new Set(next.lookbook.photoIds)];
      if (ids.length) {
        const found = await trx.selectFrom('photos').select('id').where('id', 'in', ids).where('kind', '=', 'lifestyle').execute();
        if (found.length !== ids.length) throw unprocessable('bad_photo', 'Only photos marked “worn by a model” can be in the lookbook.');
      }
      next.lookbook = { ...next.lookbook, photoIds: ids };
    }

    await saveSettings(trx, { home: next, ...(lead !== undefined ? { topBarText: lead } : {}) }, req.staff!.id);
    await logActivity(trx, actorFrom(req), 'settings', null, 'home_sections', { home }, { home: next, ...(lead !== undefined ? { topBarText: lead } : {}) });
  });
  cache.invalidate(TAGS.settings);
  res.json(await homeView());
});

/* home page photos and video */

const VIDEO_MAX = 40 * 1024 * 1024;
const videoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: VIDEO_MAX, files: 1 } });
const Slot = z.enum(Object.keys(MEDIA_SLOTS) as [MediaSlot, ...MediaSlot[]]);

/** The video's real type, from its first bytes (not its name): MP4 has "ftyp" at byte 4, WebM starts with the EBML mark. */
function videoType(buf: Buffer): VideoRef['type'] | null {
  if (buf.length > 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') return 'video/mp4';
  if (buf.length > 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return 'video/webm';
  return null;
}

const mediaKeys = (m: ImageRef | VideoRef | null) => (!m ? [] : 'type' in m ? [m.key] : imageKeys(m.key));

/** Stores the new file in its slot, then removes the old file; the new file is removed if saving fails. */
async function setSlot(req: Request, slot: MediaSlot, value: ImageRef | VideoRef | null) {
  const [sec, field] = MEDIA_SLOTS[slot];
  let old: ImageRef | VideoRef | null = null;
  try {
    await withTx(async (trx) => {
      const { home } = await lockHome(trx);
      old = ((home[sec] as Record<string, unknown>)[field] as ImageRef | VideoRef | null) ?? null;
      const next = { ...home, [sec]: { ...(home[sec] as object), [field]: value } };
      await saveSettings(trx, { home: next as Home }, req.staff!.id);
      await logActivity(trx, actorFrom(req), 'settings', null, value ? 'home_media_set' : 'home_media_remove', { slot, key: (old as { key?: string } | null)?.key ?? null }, { slot, key: value?.key ?? null });
    });
  } catch (e) {
    if (value) await storage.remove(mediaKeys(value));
    throw e;
  }
  cache.invalidate(TAGS.settings);
  if (old) await storage.remove(mediaKeys(old));
}

contentRouter.put(
  '/home-sections/media/:slot',
  requirePermission('content', 'edit'),
  (req, res, next) => (req.params.slot === 'heroVideo' ? videoUpload : upload).single('file')(req, res, next),
  async (req, res) => {
    const slot = parse(Slot, req.params.slot);
    const file = req.file;
    if (!file) throw unprocessable('file_required', slot === 'heroVideo' ? 'Choose a video.' : 'Choose a photo.');
    if (slot === 'heroVideo') {
      const type = videoType(file.buffer);
      if (!type) throw badRequest('Use an MP4 or WebM video.');
      const key = `home/${Date.now().toString(36)}-${randomString(10)}.${type === 'video/mp4' ? 'mp4' : 'webm'}`;
      await storage.put(key, file.buffer, type);
      await setSlot(req, slot, { key, type, bytes: file.size });
    } else {
      const alt = parse(z.string().trim().max(200).default(''), req.body?.alt);
      const img = await processPhoto(file.buffer, 'home');
      await setSlot(req, slot, { key: img.baseKey, alt });
    }
    res.json(await homeView());
  },
);

contentRouter.delete('/home-sections/media/:slot', requirePermission('content', 'edit'), async (req, res) => {
  const slot = parse(Slot, req.params.slot);
  await setSlot(req, slot, null);
  res.json(await homeView());
});

/* ------------------------- settings (owner only) ------------------------- */

contentRouter.get('/settings', requirePermission('owner'), async (_req, res) => {
  res.json(await getSettings());
});

contentRouter.patch('/settings', requirePermission('owner'), async (req, res) => {
  // the home page is changed only through the Home page endpoints, which check each field (audit P6.13)
  if (req.body && typeof req.body === 'object' && ('home' in req.body || 'homeAuto' in req.body)) throw unprocessable('use_home_page', 'The home page is changed from Content → Home page, not from Settings.');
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
