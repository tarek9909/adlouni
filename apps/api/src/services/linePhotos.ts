import { db } from '../db/index.ts';
import { imageUrls } from '../lib/images.ts';

/**
 * The photo to show next to an order line: the cover photo of the line's colour, else the
 * product's cover photo. One query for any number of lines. Returns the small (400 px) URL,
 * or null when the product has no photos (or was deleted).
 */
export async function linePhotos(lines: { product_id: number; colour_id: number | null }[]): Promise<(line: { product_id: number; colour_id: number | null }) => string | null> {
  const productIds = [...new Set(lines.map((l) => l.product_id))];
  if (!productIds.length) return () => null;
  const photos = await db
    .selectFrom('photos')
    .select(['product_id', 'colour_id', 'storage_key'])
    .where('product_id', 'in', productIds)
    .orderBy('product_id')
    .orderBy('is_cover', 'desc')
    .orderBy('sort_order')
    .orderBy('id')
    .execute();
  const byColour = new Map<string, string>();
  const byProduct = new Map<number, string>();
  for (const p of photos) {
    // rows come cover-first, then in gallery order: the first one seen wins
    if (p.colour_id !== null && !byColour.has(`${p.product_id}:${p.colour_id}`)) byColour.set(`${p.product_id}:${p.colour_id}`, p.storage_key);
    if (!byProduct.has(p.product_id)) byProduct.set(p.product_id, p.storage_key);
  }
  return (l) => {
    const key = (l.colour_id !== null ? byColour.get(`${l.product_id}:${l.colour_id}`) : undefined) ?? byProduct.get(l.product_id);
    return key ? imageUrls(key).small : null;
  };
}
