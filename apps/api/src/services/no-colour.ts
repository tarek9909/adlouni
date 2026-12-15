import { db } from '../db/index.ts';
import { cache, TAGS } from '../lib/cache.ts';

export interface NoColourReport {
  /** leftover no-colour rows with nothing in them (removed when apply is true) */
  empty: { productId: number; title: string; sizeId: number; size: string }[];
  /** leftover no-colour rows that hold stock: left alone, for the owner to move by hand */
  withStock: { productId: number; title: string; sizeId: number; size: string; onHand: number; reserved: number }[];
  applied: boolean;
}

/**
 * Products that have colours but still carry "No colour" stock rows (audit P3.3: they came from adding a
 * colour to an uncoloured product before the first colour took the stock over). Rows with 0 on hand and
 * 0 held are deleted when `apply` is true; rows with stock are only listed. Safe to run twice.
 */
export async function fixNoColourRows(apply: boolean): Promise<NoColourReport> {
  const rows = await db
    .selectFrom('stock as s')
    .innerJoin('products as p', 'p.id', 's.product_id')
    .innerJoin('sizes as z', 'z.id', 's.size_id')
    .select(['s.id', 's.product_id', 'p.title', 's.size_id', 'z.label', 's.on_hand', 's.reserved'])
    .where('s.colour_id', 'is', null)
    .where((eb) => eb.exists(eb.selectFrom('colours as c').select('c.id').whereRef('c.product_id', '=', 's.product_id')))
    .orderBy('s.product_id')
    .orderBy('z.sort_order')
    .execute();
  const report: NoColourReport = { empty: [], withStock: [], applied: apply };
  const emptyIds: number[] = [];
  for (const r of rows) {
    if (r.on_hand > 0 || r.reserved > 0) report.withStock.push({ productId: r.product_id, title: r.title, sizeId: r.size_id, size: r.label, onHand: r.on_hand, reserved: r.reserved });
    else {
      report.empty.push({ productId: r.product_id, title: r.title, sizeId: r.size_id, size: r.label });
      emptyIds.push(r.id);
    }
  }
  if (apply && emptyIds.length) {
    for (let i = 0; i < emptyIds.length; i += 500) {
      // re-check inside the delete so a row that gained stock meanwhile is kept
      await db.deleteFrom('stock').where('id', 'in', emptyIds.slice(i, i + 500)).where('colour_id', 'is', null).where('on_hand', '=', 0).where('reserved', '=', 0).execute();
    }
    cache.invalidate(TAGS.catalog);
  }
  return report;
}
