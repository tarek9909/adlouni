import { priceLine, type PromotionInput } from '@adlouni/pricing';
import { sql } from 'kysely';
import { db } from '../db/index.ts';
import { imageUrls } from '../lib/images.ts';

export interface CardRow {
  id: number;
  title: string;
  slug: string;
  price_cents: number;
  category_id: number;
  category_name?: string;
}

/**
 * Product cards for lists: cover photo, sale price from running promotions, sold-out flag.
 * One query for the whole page: the cover comes from ix_photos_cover and the in-stock
 * check from ix_stock_product_size, both index-only.
 */
export async function toCards(rows: CardRow[], running: PromotionInput[]) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const extra = await db
    .selectFrom('products as p')
    .select([
      'p.id',
      (eb) => eb.selectFrom('photos as ph').select('ph.storage_key').whereRef('ph.product_id', '=', 'p.id').orderBy('ph.is_cover', 'desc').orderBy('ph.sort_order').limit(1).as('cover'),
      sql<number>`EXISTS (SELECT 1 FROM stock s WHERE s.product_id = p.id AND s.available > 0)`.as('in_stock'),
    ])
    .where('p.id', 'in', ids)
    .execute();
  const by = new Map(extra.map((e) => [e.id, e]));
  return rows.map((r) => {
    const q = priceLine({ key: String(r.id), productId: r.id, categoryId: r.category_id, qty: 1, unitPriceCents: r.price_cents }, running);
    const promo = q.promotionId ? running.find((p) => p.id === q.promotionId) : undefined;
    const e = by.get(r.id);
    return {
      id: r.id,
      title: r.title,
      slug: r.slug,
      category: r.category_name,
      priceCents: q.unitCents,
      originalPriceCents: q.unitCents < r.price_cents ? r.price_cents : null,
      badge: promo ? (promo.kind === 'percent' ? `-${promo.value}%` : `-$${(r.price_cents - q.unitCents) / 100}`) : null,
      promotionEndsAt: promo?.endsAt ?? null,
      soldOut: !e?.in_stock,
      image: e?.cover ? imageUrls(e.cover) : null,
    };
  });
}
