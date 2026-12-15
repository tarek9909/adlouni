/** Public store API: no login (TRD section 9, public endpoints). */
import { isPromotionRunning, priceLine } from '@adlouni/pricing';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { sql } from 'kysely';
import { z } from 'zod';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { cache, TAGS, ttlUntil } from '../lib/cache.ts';
import { notFound, parse } from '../lib/errors.ts';
import { imageUrls } from '../lib/images.ts';
import { homeSeo, type ImageRef, type SectionId } from '../lib/home-settings.ts';
import { getSettings } from '../lib/settings.ts';
import { storage } from '../lib/storage.ts';
import { decodeCursor, encodeCursor } from '../lib/util.ts';
import { toCards } from '../services/cards.ts';
import { linePhotos } from '../services/linePhotos.ts';
import { lookbookRows, resolvePieceOfWeek, resolveSpotlight, slideSale } from '../services/home.ts';
import { loadPromotions } from '../services/promotions-data.ts';
import { currentSlugFor } from '../services/slugs.ts';
import { placeOrder, quoteCart, OrderBody, QuoteBody } from '../services/checkout.ts';

export const storeRouter = Router();

/* --------------------------- config and home ---------------------------- */

storeRouter.get('/store/config', async (_req, res) => {
  const data = await cache.wrap('store:config', 60_000, [TAGS.settings, TAGS.catalog, TAGS.delivery, TAGS.content], async () => {
    const s = await getSettings();
    const [categories, areas, sizes, colours, pages] = await Promise.all([
      db
        .selectFrom('categories as c')
        .select(['c.id', 'c.parent_id', 'c.name', 'c.slug', 'c.blurb', 'c.image_key'])
        // a product photo for categories without their own photo (the mega menu and the category rail):
        // the newest in-stock piece's cover, from the category or one of its sub-categories
        .select((eb) =>
          eb
            .selectFrom('products as p')
            .innerJoin('photos as ph', 'ph.product_id', 'p.id')
            .select('ph.storage_key')
            .where(sql<boolean>`(p.category_id = c.id OR p.category_id IN (SELECT k.id FROM categories k WHERE k.parent_id = c.id))`)
            .where('p.status', '=', 'published')
            .where('ph.kind', '=', 'product')
            .where(sql<boolean>`EXISTS (SELECT 1 FROM stock s WHERE s.product_id = p.id AND s.available > 0)`)
            .orderBy('p.published_at', 'desc')
            .orderBy('ph.is_cover', 'desc')
            .orderBy('ph.sort_order')
            .limit(1)
            .as('cover_key'),
        )
        // published pieces in the category and its sub-categories (the counts in the menus)
        .select((eb) =>
          eb
            .selectFrom('products as p')
            .select((e) => e.fn.countAll<number>().as('n'))
            .where(sql<boolean>`(p.category_id = c.id OR p.category_id IN (SELECT k.id FROM categories k WHERE k.parent_id = c.id))`)
            .where('p.status', '=', 'published')
            .as('product_count'),
        )
        .where('c.is_visible', '=', 1)
        .orderBy('c.sort_order')
        .execute(),
      db.selectFrom('delivery_areas').select(['id', 'name', 'fee_cents']).where('is_active', '=', 1).orderBy('sort_order').orderBy('name').execute(),
      // filter facets: sizes and colours that published products actually offer
      db
        .selectFrom('sizes as z')
        .select(['z.id', 'z.label', 'z.size_set_id'])
        .where((eb) => eb.exists(eb.selectFrom('product_sizes as ps').innerJoin('products as p', 'p.id', 'ps.product_id').select('ps.size_id').whereRef('ps.size_id', '=', 'z.id').where('p.status', '=', 'published')))
        .orderBy('z.size_set_id')
        .orderBy('z.sort_order')
        .execute(),
      db
        .selectFrom('colours as co')
        .innerJoin('products as p', 'p.id', 'co.product_id')
        .select(['co.name', (eb) => eb.fn.min('co.hex').as('hex'), (eb) => eb.fn.countAll<number>().as('n')])
        .where('p.status', '=', 'published')
        .groupBy('co.name')
        .orderBy('n', 'desc')
        .limit(40)
        .execute(),
      // which info pages exist, so the menu and footer never link to a missing one; a page that still
      // holds the "[Write your ...]" placeholder is not offered until the owner has written it
      db.selectFrom('pages').select(['slug', 'title']).where('body_markdown', 'not like', '%[Write%').orderBy('id').execute(),
    ]);
    return {
      store: { name: s.store.name, whatsappNumber: s.store.whatsappNumber, phone: s.store.phone, currency: s.store.currency, contactEmail: s.store.contactEmail },
      pages,
      topBarText: s.topBarText,
      // the scrolling line: topBarText leads, then the home page's messages (docs/home-dynamic-plan.md)
      band: { messages: [s.topBarText, ...s.home.band.messages].map((m) => m.trim()).filter(Boolean), saleNote: s.home.band.saleNote },
      freeDeliveryThresholdCents: s.freeDeliveryThresholdCents,
      categories: categories.map(({ image_key, cover_key, product_count, ...c }) => ({ ...c, product_count: Number(product_count), image: image_key ? imageUrls(image_key) : null, cover: cover_key ? imageUrls(cover_key) : null })),
      deliveryAreas: areas,
      sizes,
      colours: colours.map((c) => ({ name: c.name, hex: c.hex })),
      branches: s.branches,
    };
  });
  // whether the header shows Sale: worked out per request from the cached promotions, so it
  // flips when a promotion starts or ends instead of waiting for the config cache to expire
  const { promotions } = await loadPromotions();
  const now = new Date();
  const saleOn = promotions.some((p) => p.kind !== 'order_amount' && isPromotionRunning(p, now) && (p.target === 'store' || p.productIds.length > 0 || p.categoryIds.length > 0));
  res.set('Cache-Control', 'public, max-age=30').json({ ...data, saleOn });
});

storeRouter.get('/store/home', async (_req, res) => {
  const { promotions, nextChangeAt } = await loadPromotions();
  const data = await cache.wrap('store:home', ttlUntil(nextChangeAt), [TAGS.catalog, TAGS.promotions, TAGS.content, TAGS.settings], async () => {
    const now = new Date();
    const running = promotions.filter((p) => isPromotionRunning(p, now));
    const settings = await getSettings();
    const home = settings.home;
    // only the sections that show are worked out (docs/home-dynamic-plan.md §5)
    const sections = home.sections.filter((s) => s.visible).map((s) => s.id);
    const on = (id: SectionId) => sections.includes(id);
    const [slides, featuredRows, categories, lookRows] = await Promise.all([
      db
        .selectFrom('home_slides as h')
        .leftJoin('promotions as p', 'p.id', 'h.promotion_id')
        .select(['h.id', 'h.placement', 'h.image_key', 'h.title', 'h.text', 'h.button_text', 'h.link_url', 'h.second_button_text', 'h.second_button_url', 'h.keep_after_sale', 'h.promotion_id'])
        .select(['p.starts_at as promo_starts_at', 'p.ends_at as promo_ends_at', 'p.is_paused as promo_paused'])
        .where('h.is_active', '=', 1)
        .where((eb) => eb.or([eb('h.starts_at', 'is', null), eb('h.starts_at', '<=', now)]))
        .where((eb) => eb.or([eb('h.ends_at', 'is', null), eb('h.ends_at', '>', now)]))
        .orderBy('h.sort_order')
        .execute(),
      on('featured')
        ? db
            .selectFrom('products as p')
            .innerJoin('categories as c', 'c.id', 'p.category_id')
            .select(['p.id', 'p.title', 'p.slug', 'p.price_cents', 'p.category_id', 'c.name as category_name'])
            .where('p.status', '=', 'published')
            .where('p.is_featured', '=', 1)
            .orderBy('p.published_at', 'desc')
            .limit(home.featured.limit)
            .execute()
        : [],
      db
        .selectFrom('categories as c')
        .select(['c.id', 'c.parent_id', 'c.name', 'c.slug', 'c.blurb', 'c.image_key'])
        .select((eb) =>
          // published pieces in the category and its sub-categories (a parent whose pieces are all in sub-categories still counts)
          eb
            .selectFrom('products as p')
            .select((e) => e.fn.countAll<number>().as('n'))
            .where(sql<boolean>`(p.category_id = c.id OR p.category_id IN (SELECT k.id FROM categories k WHERE k.parent_id = c.id))`)
            .where('p.status', '=', 'published')
            .as('product_count'),
        )
        // a product photo for categories without their own photo: the newest in-stock piece's cover
        .select((eb) =>
          eb
            .selectFrom('products as p')
            .innerJoin('photos as ph', 'ph.product_id', 'p.id')
            .select('ph.storage_key')
            .where(sql<boolean>`(p.category_id = c.id OR p.category_id IN (SELECT k.id FROM categories k WHERE k.parent_id = c.id))`)
            .where('p.status', '=', 'published')
            .where('ph.kind', '=', 'product')
            .where(sql<boolean>`EXISTS (SELECT 1 FROM stock s WHERE s.product_id = p.id AND s.available > 0)`)
            .orderBy('p.published_at', 'desc')
            .orderBy('ph.is_cover', 'desc')
            .orderBy('ph.sort_order')
            .limit(1)
            .as('cover_key'),
        )
        .where('c.is_visible', '=', 1)
        .orderBy('c.sort_order')
        .execute(),
      on('lookbook') ? lookbookRows(home.lookbook) : [],
    ]);
    const cats = categories.map(({ image_key, cover_key, ...c }) => ({
      ...c,
      product_count: Number(c.product_count),
      image: image_key ? imageUrls(image_key) : null,
      cover: cover_key ? imageUrls(cover_key) : null,
    }));

    // piece of the week: the owner's piece, or this week's automatic pick (services/home.ts)
    const week = on('week') ? await resolvePieceOfWeek(now) : null;
    const weekSlug = week ? (await db.selectFrom('products').select('slug').where('id', '=', week.productId).where('status', '=', 'published').executeTakeFirst())?.slug : undefined;
    const weekProduct = weekSlug ? await storeProduct(weekSlug, promotions) : null;
    const chosenWeek = week?.source === 'chosen';

    // spotlight: a category with its photo and four of its pieces (services/home.ts decides which)
    const chosen = home.spotlight;
    const spot = on('spotlight') ? await resolveSpotlight(home) : null;
    const spotCat = spot ? cats.find((c) => c.id === spot.categoryId) : undefined;
    let spotRows: Array<{ id: number; title: string; slug: string; price_cents: number; category_id: number; category_name: string }> = [];
    if (spot && spotCat) {
      const found = await db
        .selectFrom('products as p')
        .innerJoin('categories as c', 'c.id', 'p.category_id')
        .select(['p.id', 'p.title', 'p.slug', 'p.price_cents', 'p.category_id', 'c.name as category_name'])
        .where('p.id', 'in', spot.pieceIds)
        .execute();
      spotRows = spot.pieceIds.map((id) => found.find((r) => r.id === id)).filter((r): r is (typeof found)[number] => !!r);
    }

    const img = (ref: ImageRef | null) => (ref ? { img: imageUrls(ref.key), alt: ref.alt } : null);
    const branches = settings.branches.length;
    const video = home.heroVideo && home.hero.video ? { url: storage.url(home.hero.video.key), type: home.hero.video.type } : null;
    return {
      sections,
      hero: { video, poster: home.hero.poster ? imageUrls(home.hero.poster.key) : null, eyebrow: home.hero.eyebrow, showSeal: home.hero.showSeal },
      // kept for older clients: whether the banner video plays
      heroVideo: !!video,
      // the carousel at the top; banners are the full-width lifestyle photos between sections
      slides: slides
        .filter((s) => s.placement === 'carousel' && !(slideSale(s, now) === 'ended' && !s.keep_after_sale))
        .map(({ placement: _p, second_button_text, second_button_url, keep_after_sale: _k, promotion_id: _i, promo_starts_at, promo_ends_at, promo_paused: _s, ...s }) => {
          const state = slideSale({ promotion_id: _i, promo_starts_at, promo_ends_at, promo_paused: _s }, now);
          return {
            ...s,
            // the countdown runs only while the sale does; before it starts the slide says when it will
            countdown_to: state === 'running' ? promo_ends_at : null,
            countdown_from: state === 'scheduled' ? promo_starts_at : null,
            more: second_button_text && second_button_url ? { label: second_button_text, to: second_button_url } : null,
            image: imageUrls(s.image_key),
          };
        }),
      banners: on('banners')
        ? slides
            .filter((s) => s.placement === 'banner')
            .map(({ placement: _p, second_button_text: _t, second_button_url: _u, keep_after_sale: _k, promotion_id: _i, promo_starts_at: _a, promo_ends_at: _b, promo_paused: _c, ...s }) => ({ ...s, image: imageUrls(s.image_key) }))
        : [],
      featured: await toCards(featuredRows, running),
      promotions: running
        .filter((p) => (p.kind === 'order_amount' ? p.minOrderCents !== null : p.target === 'store' || p.productIds.length > 0 || p.categoryIds.length > 0))
        .map((p) => ({ id: p.id, kind: p.kind, value: p.value, minOrderCents: p.minOrderCents, target: p.target, endsAt: p.endsAt })),
      categories: cats,
      pieceOfWeek: weekProduct
        ? {
            product: weekProduct,
            colourId: weekProduct.colours.some((c) => c.id === week!.colourId) ? week!.colourId : null,
            eyebrow: home.pieceOfWeek.eyebrow,
            // the owner's own words and photo apply to their chosen piece only
            title: chosenWeek && home.pieceOfWeek.title ? home.pieceOfWeek.title : null,
            text: chosenWeek && home.pieceOfWeek.text ? home.pieceOfWeek.text : null,
            photo: chosenWeek ? img(home.pieceOfWeek.photo) : null,
          }
        : null,
      spotlight:
        spotCat && spotRows.length
          ? {
              category: spotCat,
              items: await toCards(spotRows, running),
              photo: img(chosen.photo),
              eyebrow: fill(chosen.eyebrow, { count: String(spot!.count), category: spotCat.name.toLowerCase() }),
              button: fill(chosen.button, { count: String(spot!.count), category: spotCat.name.toLowerCase() }),
            }
          : null,
      lookbook: lookRows.map((l) => {
        const priced = priceLine({ key: String(l.product_id), productId: l.product_id, categoryId: l.category_id, qty: 1, unitPriceCents: l.price_cents }, running);
        return { id: l.id, image: imageUrls(l.storage_key), product: { title: l.title, slug: l.slug, priceCents: priced.unitCents } };
      }),
      copy: {
        sale: home.sale,
        categories: home.categories,
        featured: { eyebrow: home.featured.eyebrow, title: home.featured.title },
        lookbook: { eyebrow: home.lookbook.eyebrow, title: home.lookbook.title, hint: home.lookbook.hint },
        story: {
          eyebrow: home.story.eyebrow,
          title: home.story.title,
          text: home.story.text,
          photo1: img(home.story.photo1),
          photo2: img(home.story.photo2),
          // {branches} is the number of branches; the figure hides while there are none
          figures: home.story.figures.flatMap((f) => {
            if (!f.value.includes('{branches}')) return [f];
            if (!branches) return [];
            return [{ label: branches === 1 && f.label === 'Branches' ? 'Shop' : f.label, value: fill(f.value, { branches: String(branches) }) }];
          }),
          button: home.story.button,
        },
        services: home.services,
        statement: { ...home.statement, pill1: home.statement.pill1 ? imageUrls(home.statement.pill1.key) : null, pill2: home.statement.pill2 ? imageUrls(home.statement.pill2.key) : null },
      },
      // the same title and description the server writes into the page's head (modules/seo.ts), so the tab never changes after loading
      seo: homeSeo(home, settings.store.name),
    };
  });
  res.json(data);
});

/** Fills {placeholders}; unknown ones stay as typed. */
function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
}

/* ------------------------------ product list ---------------------------- */

const ListQuery = z.object({
  category: z.string().max(140).optional(),
  sale: z.enum(['1', 'true']).optional(),
  sizes: z.string().max(200).optional(), // comma-separated size ids
  colours: z.string().max(300).optional(), // comma-separated colour names
  minPrice: z.coerce.number().int().min(0).optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  // an old or mistyped sort (?sort=popular, ?sort=) falls back to newest instead of failing the page
  sort: z.enum(['newest', 'price_asc', 'price_desc']).catch('newest'),
  inStock: z.enum(['1', 'true']).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(48).default(24),
});

type Cursor = { v: string | number; id: number };

storeRouter.get('/products', async (req, res) => {
  const f = parse(ListQuery, req.query);
  const { promotions, nextChangeAt } = await loadPromotions();
  const key = `store:list:${JSON.stringify(f)}`;
  const data = await cache.wrap(key, ttlUntil(nextChangeAt, 30_000), [TAGS.catalog, TAGS.promotions], async () => {
    const now = new Date();
    const running = promotions.filter((p) => isPromotionRunning(p, now) && p.kind !== 'order_amount');
    const sizeIds = (f.sizes ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 20);
    const colourNames = (f.colours ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20);
    const none = { items: [], nextCursor: null, total: 0, facets: { sizes: [] as number[], colours: [] as string[] } };
    // the filtered list; `variants` false leaves the size and colour choices out (for the filter options)
    const build = async (variants: boolean) => {
      let b = db
        .selectFrom('products as p')
        .innerJoin('categories as c', 'c.id', 'p.category_id')
        .select(['p.id', 'p.title', 'p.slug', 'p.price_cents', 'p.category_id', 'p.published_at', 'c.name as category_name'])
        .where('p.status', '=', 'published');
      if (f.category) {
        const cat = await db.selectFrom('categories').select('id').where('slug', '=', f.category).where('is_visible', '=', 1).executeTakeFirst();
        if (!cat) return null;
        const children = await db.selectFrom('categories').select('id').where('parent_id', '=', cat.id).execute();
        b = b.where('p.category_id', 'in', [cat.id, ...children.map((x) => x.id)]);
      }
      if (f.sale && !running.some((p) => p.target === 'store')) {
        const prodIds = running.filter((p) => p.target === 'products').flatMap((p) => p.productIds);
        const catIds = running.filter((p) => p.target === 'categories').flatMap((p) => p.categoryIds);
        if (!prodIds.length && !catIds.length) return null;
        b = b.where((eb) =>
          eb.or([
            ...(prodIds.length ? [eb('p.id', 'in', prodIds)] : []),
            ...(catIds.length ? [eb('p.category_id', 'in', catIds)] : []),
          ]),
        );
      }
      if (variants && sizeIds.length) {
        // index-only semi-join on ix_stock_product_size (backend plan section 8)
        b = b.where((eb) => eb.exists(eb.selectFrom('stock as s').select('s.id').whereRef('s.product_id', '=', 'p.id').where('s.size_id', 'in', sizeIds).where('s.available', '>', 0)));
      }
      if (f.inStock) b = b.where(sql<boolean>`EXISTS (SELECT 1 FROM stock s WHERE s.product_id = p.id AND s.available > 0)`);
      if (variants && colourNames.length) {
        b = b.where((eb) => eb.exists(eb.selectFrom('colours as co').select('co.id').whereRef('co.product_id', '=', 'p.id').where('co.name', 'in', colourNames)));
      }
      return b;
    };
    const q0 = await build(true);
    if (!q0) return none;
    let q = q0;
    // the price shoppers see (sale price while a promotion runs), for the price filter
    const shownOf = (r: { id: number; category_id: number; price_cents: number }) => (running.length ? priceLine({ key: String(r.id), productId: r.id, categoryId: r.category_id, qty: 1, unitPriceCents: r.price_cents }, running).unitCents : r.price_cents);
    const inPrice = (r: { id: number; category_id: number; price_cents: number }) => {
      if (f.minPrice === undefined && f.maxPrice === undefined) return true;
      const shown = shownOf(r);
      return (f.minPrice === undefined || shown >= f.minPrice) && (f.maxPrice === undefined || shown <= f.maxPrice);
    };
    // "Showing N of T" and the filter options: first page only (later pages repeat nothing new).
    // Options come from the list with every filter except size and colour, so choosing one size
    // never hides the others; sizes count only when a piece has that size in stock (the filter's rule).
    let total = 0;
    let facets = { sizes: [] as number[], colours: [] as string[] };
    if (!f.cursor) {
      const matching = async (variants: boolean) => {
        const b = await build(variants);
        return b ? (await b.execute()).filter(inPrice).map((r) => r.id) : [];
      };
      const listed = await matching(true);
      total = listed.length;
      const all = sizeIds.length || colourNames.length ? await matching(false) : listed;
      if (all.length) {
        const [sz, co] = await Promise.all([
          db.selectFrom('stock').select('size_id').distinct().where('product_id', 'in', all).where('available', '>', 0).execute(),
          db.selectFrom('colours').select('name').distinct().where('product_id', 'in', all).execute(),
        ]);
        facets = { sizes: sz.map((r) => r.size_id).sort((a, b) => a - b), colours: co.map((r) => r.name).sort() };
      }
    }
    const extra = f.cursor ? {} : { total, facets };
    const cur = decodeCursor<Cursor>(f.cursor);
    // While a promotion runs, shoppers see sale prices, so the price sort and the price filter must
    // use them too (sorting by list price showed $27.34 before a jacket on sale at $23.70). The
    // matching products are priced here with the same function as the cards and sorted in memory:
    // a clothing catalogue is hundreds of products, and the page is cached like any other.
    if (running.length && (f.sort !== 'newest' || f.minPrice !== undefined || f.maxPrice !== undefined)) {
      const all = (await q.execute())
        .map((r) => ({ r, shown: priceLine({ key: String(r.id), productId: r.id, categoryId: r.category_id, qty: 1, unitPriceCents: r.price_cents }, running).unitCents }))
        .filter((x) => (f.minPrice === undefined || x.shown >= f.minPrice) && (f.maxPrice === undefined || x.shown <= f.maxPrice));
      const key = (x: (typeof all)[number]) => (f.sort === 'newest' ? x.r.published_at!.getTime() : x.shown);
      const dir = f.sort === 'price_asc' ? 1 : -1;
      all.sort((a, b) => dir * (key(a) - key(b)) || dir * (a.r.id - b.r.id));
      // a cursor from the other path (a promotion started between two pages) still works
      const cv = cur ? (f.sort === 'newest' ? new Date(cur.v).getTime() : Number(cur.v)) : 0;
      const after = cur ? all.filter((x) => dir * (key(x) - cv) > 0 || (key(x) === cv && dir * (x.r.id - cur.id) > 0)) : all;
      const page = after.slice(0, f.limit);
      const last = page.at(-1);
      return { ...extra, items: await toCards(page.map((x) => x.r), running), nextCursor: after.length > f.limit && last ? encodeCursor({ v: f.sort === 'newest' ? last.r.published_at!.toISOString() : key(last), id: last.r.id } satisfies Cursor) : null };
    }
    if (f.minPrice !== undefined) q = q.where('p.price_cents', '>=', f.minPrice);
    if (f.maxPrice !== undefined) q = q.where('p.price_cents', '<=', f.maxPrice);

    // Keyset paging, written as A < x OR (A = x AND id < y) so MySQL uses the index range
    if (f.sort === 'newest') {
      if (cur) {
        const at = new Date(String(cur.v));
        q = q.where((eb) => eb.or([eb('p.published_at', '<', at), eb.and([eb('p.published_at', '=', at), eb('p.id', '<', cur.id)])]));
      }
      q = q.orderBy('p.published_at', 'desc').orderBy('p.id', 'desc');
    } else if (f.sort === 'price_asc') {
      if (cur) q = q.where((eb) => eb.or([eb('p.price_cents', '>', Number(cur.v)), eb.and([eb('p.price_cents', '=', Number(cur.v)), eb('p.id', '>', cur.id)])]));
      q = q.orderBy('p.price_cents', 'asc').orderBy('p.id', 'asc');
    } else {
      if (cur) q = q.where((eb) => eb.or([eb('p.price_cents', '<', Number(cur.v)), eb.and([eb('p.price_cents', '=', Number(cur.v)), eb('p.id', '<', cur.id)])]));
      q = q.orderBy('p.price_cents', 'desc').orderBy('p.id', 'desc');
    }
    const rows = await q.limit(f.limit + 1).execute();
    const more = rows.length > f.limit;
    const page = rows.slice(0, f.limit);
    const last = page[page.length - 1];
    const nextCursor =
      more && last ? encodeCursor({ v: f.sort === 'newest' ? last.published_at!.toISOString() : last.price_cents, id: last.id } satisfies Cursor) : null;
    return { ...extra, items: await toCards(page, running), nextCursor };
  });
  res.json(data);
});

/* ---------------------------- product page ------------------------------ */

/** A published product as the product page shows it (also the home page's Piece of the week). */
async function storeProduct(slug: string, promotions: Awaited<ReturnType<typeof loadPromotions>>['promotions']) {
  const p = await db
    .selectFrom('products as p')
    .innerJoin('categories as c', 'c.id', 'p.category_id')
    .select(['p.id', 'p.title', 'p.slug', 'p.description', 'p.fabric_care', 'p.price_cents', 'p.category_id', 'p.size_guide_on', 'p.size_chart_id', 'c.name as category_name', 'c.slug as category_slug', 'c.parent_id as category_parent', 'c.is_visible as category_visible'])
    .where('p.slug', '=', slug)
    .where('p.status', '=', 'published')
    .executeTakeFirst();
  if (!p) return null;
  // breadcrumbs and "View all" go to the nearest category the store shows: a hidden one is a 404 page
  let crumb: { name: string; slug: string } | null = p.category_visible ? { name: p.category_name, slug: p.category_slug } : null;
  for (let up = p.category_parent, hops = 0; !crumb && up && hops < 3; hops++) {
    const parent = await db.selectFrom('categories').select(['name', 'slug', 'parent_id', 'is_visible']).where('id', '=', up).executeTakeFirst();
    if (!parent) break;
    if (parent.is_visible) crumb = { name: parent.name, slug: parent.slug };
    up = parent.parent_id;
  }
  const settings = await getSettings();
  const [sizes, colours, photos, stock, chart, relatedRows] = await Promise.all([
    db.selectFrom('product_sizes as ps').innerJoin('sizes as s', 's.id', 'ps.size_id').select(['s.id', 's.label']).where('ps.product_id', '=', p.id).orderBy('s.sort_order').execute(),
    db.selectFrom('colours').select(['id', 'name', 'hex']).where('product_id', '=', p.id).orderBy('sort_order').execute(),
    db.selectFrom('photos').select(['id', 'colour_id', 'kind', 'storage_key', 'width', 'height', 'is_cover']).where('product_id', '=', p.id).orderBy('is_cover', 'desc').orderBy('sort_order').execute(),
    db.selectFrom('stock').select(['colour_id', 'size_id', 'available']).where('product_id', '=', p.id).execute(),
    p.size_guide_on && p.size_chart_id ? db.selectFrom('size_charts').select(['name', 'table_json', 'notes']).where('id', '=', p.size_chart_id).executeTakeFirst() : undefined,
    db
      .selectFrom('products as r')
      .innerJoin('categories as rc', 'rc.id', 'r.category_id')
      .select(['r.id', 'r.title', 'r.slug', 'r.price_cents', 'r.category_id', 'rc.name as category_name'])
      .where('r.category_id', '=', p.category_id)
      .where('r.status', '=', 'published')
      .where('r.id', '!=', p.id)
      // pieces still in stock first: a row of sold-out suggestions helps no one
      .orderBy(sql`EXISTS (SELECT 1 FROM stock s WHERE s.product_id = r.id AND s.available > 0)`, 'desc')
      .orderBy('r.published_at', 'desc')
      .limit(4)
      .execute(),
  ]);
  const now = new Date();
  const running = promotions.filter((x) => isPromotionRunning(x, now));
  // the product's own price comes from data already loaded: no extra queries
  const priced = priceLine({ key: String(p.id), productId: p.id, categoryId: p.category_id, qty: 1, unitPriceCents: p.price_cents }, running);
  const promo = priced.promotionId ? running.find((x) => x.id === priced.promotionId) : undefined;
  const card = {
    priceCents: priced.unitCents,
    originalPriceCents: priced.unitCents < p.price_cents ? p.price_cents : null,
    badge: promo ? (promo.kind === 'percent' ? `-${promo.value}%` : `-$${(p.price_cents - priced.unitCents) / 100}`) : null,
    promotionEndsAt: promo?.endsAt ?? null,
  };
  return {
    id: p.id,
    title: p.title,
    slug: p.slug,
    description: p.description,
    fabricCare: p.fabric_care,
    category: crumb,
    priceCents: card.priceCents,
    originalPriceCents: card.originalPriceCents,
    badge: card.badge,
    promotionEndsAt: card.promotionEndsAt,
    sizes,
    colours,
    // per colour and size: in stock, and "only N left" when at or under the low-stock threshold
    availability: stock.map((s) => ({
      colourId: s.colour_id,
      sizeId: s.size_id,
      inStock: s.available > 0,
      left: s.available > 0 && s.available <= settings.lowStockThreshold ? s.available : null,
    })),
    photos: photos.map((ph) => ({ id: ph.id, colourId: ph.colour_id, kind: ph.kind, width: ph.width, height: ph.height, urls: imageUrls(ph.storage_key) })),
    sizeGuide: chart ? { name: chart.name, table: chart.table_json, notes: chart.notes } : null,
    related: await toCards(relatedRows, running),
  };
}

storeRouter.get('/products/:slug', async (req, res) => {
  const slug = parse(z.string().min(1).max(220), req.params.slug);
  const { promotions, nextChangeAt } = await loadPromotions();
  const load = (s: string) => cache.wrap(`store:product:${s}`, ttlUntil(nextChangeAt, 30_000), [TAGS.catalog, TAGS.promotions], () => storeProduct(s, promotions));
  let data = await load(slug);
  if (!data) {
    // a renamed product still answers its old address with the product itself; its `slug` field is
    // the current one, so the store app can put the right address in the browser (audit P9.2)
    const current = await currentSlugFor(slug);
    data = current ? await load(current) : null;
  }
  if (!data) throw notFound('Product');
  res.json(data);
});

/* -------------------------------- search -------------------------------- */

storeRouter.get('/search', async (req, res) => {
  const { q, limit } = parse(z.object({ q: z.string().trim().min(1).max(100), limit: z.coerce.number().int().min(1).max(48).default(24) }), req.query);
  // each word must match (prefix search); operator characters are stripped
  const terms = q
    .replace(/[+\-<>()~*"@]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 8)
    .map((w) => `+${w}*`)
    .join(' ');
  if (!terms) return res.json({ items: [] });
  const { promotions, nextChangeAt } = await loadPromotions();
  const now = new Date();
  // repeated searches ("hoodie") are served from memory until the catalogue or promotions change
  const items = await cache.wrap(`store:search:${terms}:${limit}`, ttlUntil(nextChangeAt, 60_000), [TAGS.catalog, TAGS.promotions], async () => {
    const rows = await db
      .selectFrom('products as p')
      .innerJoin('categories as c', 'c.id', 'p.category_id')
      .select(['p.id', 'p.title', 'p.slug', 'p.price_cents', 'p.category_id', 'c.name as category_name'])
      .where('p.status', '=', 'published')
      .where(sql<boolean>`MATCH(p.title, p.search_text) AGAINST (${terms} IN BOOLEAN MODE)`)
      .limit(limit)
      .execute();
    return toCards(rows, promotions.filter((p) => isPromotionRunning(p, now)));
  });
  res.json({ items });
});

/* ------------------------------ info pages ------------------------------ */

storeRouter.get('/pages/:slug', async (req, res) => {
  const slug = parse(z.string().max(80), req.params.slug);
  const page = await cache.wrap(`store:page:${slug}`, 300_000, [TAGS.content], () =>
    db.selectFrom('pages').select(['slug', 'title', 'body_markdown', 'updated_at']).where('slug', '=', slug).executeTakeFirst(),
  );
  if (!page) throw notFound('Page');
  res.json(page);
});

/* --------------------------- cart and checkout -------------------------- */

const checkoutLimiter = rateLimit({
  windowMs: 60_000,
  limit: config.CHECKOUT_RATE_PER_MIN,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({ error: { code: 'too_many_requests', message: 'Too many requests. Please wait a minute.' } });
  },
});

storeRouter.post('/cart/quote', checkoutLimiter, async (req, res) => {
  res.json(await quoteCart(parse(QuoteBody, req.body)));
});

storeRouter.post('/orders', checkoutLimiter, async (req, res) => {
  const key = req.get('Idempotency-Key') ?? '';
  const result = await placeOrder(parse(OrderBody, req.body), key, req.id ? String(req.id) : null);
  res.status(result.created ? 201 : 200).json(result.order);
});

storeRouter.get('/orders/track/:token', async (req, res) => {
  // a mistyped or cut-off link is simply an order we cannot find, not a validation problem
  const token = req.params.token ?? '';
  if (!/^[A-Za-z0-9]{24}$/.test(token)) throw notFound('Order');
  const o = await db
    .selectFrom('orders as o')
    .innerJoin('delivery_areas as a', 'a.id', 'o.area_id')
    .select(['o.id', 'o.number', 'o.name', 'o.status', 'o.placed_at', 'o.subtotal_cents', 'o.promo_savings_cents', 'o.order_offer_cents', 'o.code_discount_cents', 'o.delivery_fee_cents', 'o.total_cents', 'a.name as area'])
    .where('o.tracking_token', '=', token)
    .executeTakeFirst();
  if (!o) throw notFound('Order');
  const [items, history] = await Promise.all([
    db.selectFrom('order_items').select(['product_id', 'colour_id', 'title_snapshot as title', 'colour_snapshot as colour', 'size_snapshot as size', 'qty', 'unit_price_cents', 'line_total_cents']).where('order_id', '=', o.id).execute(),
    db.selectFrom('order_status_history').select(['to_status as status', 'created_at as at']).where('order_id', '=', o.id).orderBy('id').execute(),
  ]);
  // Only the first name and the area: never the full address or phone (TRD section 10)
  const { id: _id, name, ...rest } = o;
  void _id;
  const photoOf = await linePhotos(items);
  res.set('Cache-Control', 'no-store').json({
    ...rest,
    firstName: name.split(' ')[0],
    items: items.map(({ product_id: _p, colour_id: _c, ...it }, i) => ({ ...it, image: photoOf(items[i]!) })),
    history,
  });
});
