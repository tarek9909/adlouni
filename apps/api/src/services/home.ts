/**
 * The home page's picked content (docs/home-dynamic-plan.md §4–5): the Piece of the week (chosen,
 * or picked automatically once a week) and the lookbook photos (chosen, or automatic).
 */
import { sql } from 'kysely';
import { db, type Tx } from '../db/index.ts';
import { readHome, type Home } from '../lib/home-settings.ts';
import { getSettings, saveSettings, type Settings } from '../lib/settings.ts';

/** The Monday that starts the week of `now` in the store's time zone, as YYYY-MM-DD. */
export function weekStart(now: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday!);
  const local = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) - day));
  return local.toISOString().slice(0, 10);
}

export interface Candidate {
  id: number;
  featured: boolean;
  publishedAt: number;
  sizesInStock: number;
  worn: boolean;
  wornColourId: number | null;
  sold: number;
}

/**
 * The automatic rule, without the database: published pieces only (the caller's query).
 * 1. worn by a model and in stock in at least two sizes, ranked by units sold in the last 28
 *    days, then featured, then newest; 2. else a featured piece in stock; 3. else the newest piece
 *    in stock. Last week's pick is skipped when another piece qualifies at the same level.
 */
export function rankAuto(rows: Candidate[], skip: number | null): Candidate | null {
  const order = (a: Candidate, b: Candidate) => b.sold - a.sold || Number(b.featured) - Number(a.featured) || b.publishedAt - a.publishedAt || b.id - a.id;
  const tiers = [
    rows.filter((r) => r.worn && r.sizesInStock >= 2).sort(order),
    rows.filter((r) => r.featured && r.sizesInStock > 0).sort((a, b) => b.publishedAt - a.publishedAt || b.id - a.id),
    rows.filter((r) => r.sizesInStock > 0).sort((a, b) => b.publishedAt - a.publishedAt || b.id - a.id),
  ];
  for (const tier of tiers) {
    if (!tier.length) continue;
    return tier.find((r) => r.id !== skip) ?? tier[0]!;
  }
  return null;
}

async function candidates(now: Date): Promise<Candidate[]> {
  const since = new Date(now.getTime() - 28 * 86_400_000);
  const rows = await db
    .selectFrom('products as p')
    .select(['p.id', 'p.is_featured', 'p.published_at'])
    .select(sql<number>`(SELECT COUNT(DISTINCT s.size_id) FROM stock s WHERE s.product_id = p.id AND s.available > 0)`.as('sizes_in'))
    .select(sql<number>`EXISTS (SELECT 1 FROM photos ph WHERE ph.product_id = p.id AND ph.kind = 'lifestyle')`.as('worn'))
    .select(sql<number | null>`(SELECT ph.colour_id FROM photos ph WHERE ph.product_id = p.id AND ph.kind = 'lifestyle' ORDER BY ph.sort_order, ph.id LIMIT 1)`.as('worn_colour'))
    .select(
      sql<string>`(SELECT COALESCE(SUM(oi.qty), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE oi.product_id = p.id AND o.placed_at >= ${since} AND o.status NOT IN ('cancelled', 'refused', 'returned'))`.as('sold'),
    )
    .where('p.status', '=', 'published')
    .execute();
  return rows.map((r) => ({
    id: r.id,
    featured: Boolean(r.is_featured),
    publishedAt: r.published_at ? new Date(r.published_at).getTime() : 0,
    sizesInStock: Number(r.sizes_in),
    worn: Boolean(Number(r.worn)),
    wornColourId: r.worn_colour ?? null,
    sold: Number(r.sold),
  }));
}

export interface WeekPick {
  productId: number;
  colourId: number | null;
  /** chosen: the owner's piece; auto: the weekly pick; fallback: the owner's piece is unavailable, so the weekly pick shows */
  source: 'chosen' | 'auto' | 'fallback';
}

/**
 * The automatic pick for this week. It is kept in settings.homeAuto so it stays the same all
 * week; a new week (or the kept piece selling out) picks again, skipping the previous week's piece.
 */
async function autoPick(settings: Settings, now: Date): Promise<Omit<WeekPick, 'source'> | null> {
  const rows = await candidates(now);
  const week = weekStart(now, settings.store.timeZone);
  const kept = settings.homeAuto;
  const keptRow = kept?.week === week && kept.productId ? rows.find((r) => r.id === kept.productId && r.sizesInStock > 0) : undefined;
  if (keptRow) return { productId: keptRow.id, colourId: keptRow.wornColourId };
  const prev = kept ? (kept.week === week ? kept.prevProductId : kept.productId) : null;
  const pick = rankAuto(rows, prev);
  const next = { week, productId: pick?.id ?? null, prevProductId: prev };
  if (!kept || kept.week !== next.week || kept.productId !== next.productId || kept.prevProductId !== next.prevProductId) await saveSettings(db, { homeAuto: next }, null);
  return pick ? { productId: pick.id, colourId: pick.wornColourId } : null;
}

/** What the Piece of the week shows now. Null when the store has nothing in stock. */
export async function resolvePieceOfWeek(now = new Date()): Promise<WeekPick | null> {
  const settings = await getSettings();
  const w = settings.home.pieceOfWeek;
  if (w.mode === 'chosen' && w.productId) {
    const ok = await db
      .selectFrom('products as p')
      .select('p.id')
      .where('p.id', '=', w.productId)
      .where('p.status', '=', 'published')
      .where(sql<boolean>`EXISTS (SELECT 1 FROM stock s WHERE s.product_id = p.id AND s.available > 0)`)
      .executeTakeFirst();
    if (ok) {
      // a colour that was deleted since counts as none (audit P6.2)
      const colour = w.colourId ? await db.selectFrom('colours').select('id').where('id', '=', w.colourId).where('product_id', '=', w.productId).executeTakeFirst() : undefined;
      return { productId: w.productId, colourId: colour ? w.colourId : null, source: 'chosen' };
    }
    const auto = await autoPick(settings, now);
    return auto ? { ...auto, source: 'fallback' } : null;
  }
  const auto = await autoPick(settings, now);
  return auto ? { ...auto, source: 'auto' } : null;
}

export interface LookRow {
  id: number;
  storage_key: string;
  colour_id: number | null;
  product_id: number;
  title: string;
  slug: string;
  price_cents: number;
  category_id: number;
}

const lookBase = () =>
  db
    .selectFrom('photos as ph')
    .innerJoin('products as p', 'p.id', 'ph.product_id')
    .select(['ph.id', 'ph.storage_key', 'ph.colour_id', 'p.id as product_id', 'p.title', 'p.slug', 'p.price_cents', 'p.category_id'])
    .where('ph.kind', '=', 'lifestyle')
    .where('p.status', '=', 'published');

/**
 * Lookbook photos: automatic (worn photos of published pieces, featured first, newest first, up
 * to 10), or the owner's photos in their order, topped up automatically to the minimum of 4.
 */
export async function lookbookRows(look: Home['lookbook']): Promise<LookRow[]> {
  const auto = () => lookBase().orderBy('p.is_featured', 'desc').orderBy('ph.id', 'desc').limit(12).execute();
  if (look.mode !== 'chosen' || !look.photoIds.length) return (await auto()).slice(0, 10);
  const found = await lookBase().where('ph.id', 'in', look.photoIds).execute();
  const out = look.photoIds.map((id) => found.find((r) => r.id === id)).filter((r): r is LookRow => !!r);
  if (out.length < 4) for (const r of await auto()) if (out.length < 4 && !out.some((x) => x.id === r.id)) out.push(r);
  return out;
}

/**
 * Locks the home settings row for the rest of the transaction and returns the settings read fresh,
 * so two editors saving at once are applied one after the other, each on top of the other (audit
 * P6.12). The row is created first when the table has never held one.
 */
export async function lockHome(trx: Tx): Promise<Settings> {
  await trx
    .insertInto('settings')
    .values({ key: 'home', value_json: JSON.stringify(readHome(undefined)), updated_by_staff_id: null })
    .onDuplicateKeyUpdate({ key: 'home' })
    .execute();
  await trx.selectFrom('settings').select('key').where('key', '=', 'home').forUpdate().executeTakeFirstOrThrow();
  return getSettings(trx);
}

/* ------------------------------- spotlight ------------------------------- */

export interface SpotCategory {
  id: number;
  name: string;
  hasPhoto: boolean;
  /** published pieces in stock, counting the category's sub-categories */
  inStock: number;
}

/** The ids of a category and its sub-categories. */
export async function categoryFamily(categoryId: number, q: Tx | typeof db = db): Promise<number[]> {
  const kids = await q.selectFrom('categories').select('id').where('parent_id', '=', categoryId).execute();
  return [categoryId, ...kids.map((k) => k.id)];
}

const IN_STOCK = sql<boolean>`EXISTS (SELECT 1 FROM stock s WHERE s.product_id = p.id AND s.available > 0)`;

/** Visible top-level categories with their in-stock piece counts (sub-categories included), in menu order. */
export async function spotCategories(): Promise<SpotCategory[]> {
  const rows = await db
    .selectFrom('categories as c')
    .select(['c.id', 'c.name', 'c.image_key'])
    .select(
      sql<number>`(SELECT COUNT(*) FROM products p WHERE p.status = 'published'
        AND (p.category_id = c.id OR p.category_id IN (SELECT k.id FROM categories k WHERE k.parent_id = c.id))
        AND EXISTS (SELECT 1 FROM stock s WHERE s.product_id = p.id AND s.available > 0))`.as('in_stock'),
    )
    .where('c.is_visible', '=', 1)
    .where('c.parent_id', 'is', null)
    .orderBy('c.sort_order')
    .orderBy('c.id')
    .execute();
  return rows.map((r) => ({ id: r.id, name: r.name, hasPhoto: !!r.image_key, inStock: Number(r.in_stock) }));
}

export const SPOT_PIECES = 4;

/**
 * The four pieces a category shows: the owner's choices that are published and sit in the category
 * or one of its sub-categories (in the order chosen), then in-stock pieces of the category, featured
 * first and newest first. Fewer than four means the Spotlight does not show (audit P6.6, P6.7).
 */
export async function spotPieces(categoryId: number, chosen: number[]): Promise<number[]> {
  const family = await categoryFamily(categoryId);
  const mine = chosen.length
    ? await db.selectFrom('products as p').select('p.id').where('p.id', 'in', chosen).where('p.status', '=', 'published').where('p.category_id', 'in', family).execute()
    : [];
  const out = chosen.filter((id) => mine.some((m) => m.id === id));
  if (out.length < SPOT_PIECES) {
    const more = await db
      .selectFrom('products as p')
      .select('p.id')
      .where('p.status', '=', 'published')
      .where('p.category_id', 'in', family)
      .where(IN_STOCK)
      .orderBy('p.is_featured', 'desc')
      .orderBy('p.published_at', 'desc')
      .orderBy('p.id', 'desc')
      .limit(SPOT_PIECES * 3)
      .execute();
    for (const r of more) if (out.length < SPOT_PIECES && !out.includes(r.id)) out.push(r.id);
  }
  return out.slice(0, SPOT_PIECES);
}

export interface SpotPick {
  categoryId: number;
  name: string;
  pieceIds: number[];
  /** published pieces in stock in the category, sub-categories included */
  count: number;
  /** chosen: the owner's category; auto: none chosen; fallback: the owner's category cannot show, so another does */
  source: 'chosen' | 'auto' | 'fallback';
}

/**
 * What the Spotlight shows: the owner's category when it is visible and has four pieces to show;
 * otherwise the first category (with a photo first) that does; otherwise nothing.
 */
export async function resolveSpotlight(home: Home): Promise<SpotPick | null> {
  const cats = await spotCategories();
  const wanted = home.spotlight.categoryId;
  const mine = wanted === null ? undefined : cats.find((c) => c.id === wanted);
  if (mine) {
    const pieceIds = await spotPieces(mine.id, home.spotlight.productIds);
    if (pieceIds.length >= SPOT_PIECES) return { categoryId: mine.id, name: mine.name, pieceIds, count: mine.inStock, source: 'chosen' };
  }
  const order = [...cats.filter((c) => c.hasPhoto), ...cats.filter((c) => !c.hasPhoto)];
  for (const c of order) {
    if (c.id === wanted || c.inStock < SPOT_PIECES) continue;
    const pieceIds = await spotPieces(c.id, []);
    if (pieceIds.length >= SPOT_PIECES) return { categoryId: c.id, name: c.name, pieceIds, count: c.inStock, source: wanted === null ? 'auto' : 'fallback' };
  }
  return null;
}

/** Where a slide's linked promotion stands (audit P6.10). */
export function slideSale(
  s: { promotion_id: number | null; promo_starts_at: Date | null; promo_ends_at: Date | null; promo_paused: number | null },
  now: Date,
): 'none' | 'paused' | 'ended' | 'scheduled' | 'running' {
  if (!s.promotion_id || !s.promo_starts_at) return 'none';
  if (s.promo_ends_at && s.promo_ends_at <= now) return 'ended';
  if (s.promo_paused) return 'paused';
  return s.promo_starts_at > now ? 'scheduled' : 'running';
}

export type SlideState = 'shown' | 'off' | 'scheduled' | 'expired' | 'sale_ended';

/** Whether the store shows a slide now, and if not why (the dashboard says the same; audit P6.4, P6.10). */
export function slideState(
  s: { is_active: number | boolean; starts_at: Date | null; ends_at: Date | null; keep_after_sale: number | boolean; promotion_id: number | null; promo_starts_at: Date | null; promo_ends_at: Date | null; promo_paused: number | null },
  now: Date,
): SlideState {
  if (!s.is_active) return 'off';
  if (s.starts_at && s.starts_at > now) return 'scheduled';
  if (s.ends_at && s.ends_at <= now) return 'expired';
  if (slideSale(s, now) === 'ended' && !s.keep_after_sale) return 'sale_ended';
  return 'shown';
}
