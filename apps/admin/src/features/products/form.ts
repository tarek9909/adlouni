import type { ProductFormValues } from './ProductFields.tsx';
import type { ProductDetail } from './types.ts';

export const toForm = (p: ProductDetail): ProductFormValues => ({
  title: p.title,
  slug: p.slug,
  description: p.description ?? '',
  fabricCare: p.fabric_care ?? '',
  categoryId: p.category_id,
  sizeSetId: p.size_set_id,
  priceCents: p.price_cents,
  costCents: p.cost_cents,
  status: p.status,
  isFeatured: p.is_featured,
  sizeGuideOn: p.size_guide_on,
  sizeChartId: p.size_chart_id,
});

/** True when the fields of the main form are the same in both versions of the product. */
export const sameForm = (a: ProductFormValues, b: ProductFormValues) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Only the main form's fields matter for "someone else saved this product": a stock, photo, colour or
 * size save (yours included) moves `updated_at` but changes none of them (audit P3.7).
 */
export function changedByOthers(known: ProductFormValues, incoming: ProductDetail): boolean {
  return !sameForm(known, toForm(incoming));
}
