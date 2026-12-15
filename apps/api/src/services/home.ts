/**
 * The home page's picked content (docs/home-dynamic-plan.md §4–5): the Piece of the week (chosen,
 * or picked automatically once a week) and the lookbook photos (chosen, or automatic).
 */
import { sql } from 'kysely';
import { db } from '../db/index.ts';
import type { Home } from '../lib/home-settings.ts';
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
    if (ok) return { productId: w.productId, colourId: w.colourId, source: 'chosen' };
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
