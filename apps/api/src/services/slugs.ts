import { db } from '../db/index.ts';

/**
 * The current address of a published product that used to be called `oldSlug` (audit P9.2), or null
 * when that address never belonged to a product, or the product is not on sale any more. Renaming
 * a product keeps its old address in product_slugs; a live product's own address always wins.
 */
export async function currentSlugFor(oldSlug: string): Promise<string | null> {
  const row = await db
    .selectFrom('product_slugs as h')
    .innerJoin('products as p', 'p.id', 'h.product_id')
    .select('p.slug')
    .where('h.slug', '=', oldSlug)
    .where('p.status', '=', 'published')
    .where('p.slug', '!=', oldSlug)
    .executeTakeFirst();
  return row?.slug ?? null;
}
