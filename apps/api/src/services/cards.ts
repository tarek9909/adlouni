import { priceLine, type PromotionInput } from '@adlouni/pricing';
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

/** Colour dots shown on a card; the rest are counted ("+3"). */
const CARD_COLOURS = 6;

/**
 * Product cards for lists: cover photo, a second photo for hover (a lifestyle photo when there is
 * one), colour dots, sale price from running promotions, sold-out flag, and the sizes of the
 * cover's colour for quick add. Four small queries for the whole page, whatever its length.
 */
export async function toCards(rows: CardRow[], running: PromotionInput[]) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [photos, colours, sizes, stock] = await Promise.all([
    db.selectFrom('photos').select(['product_id', 'colour_id', 'kind', 'storage_key', 'is_cover', 'sort_order']).where('product_id', 'in', ids).orderBy('is_cover', 'desc').orderBy('sort_order').orderBy('id').execute(),
    db.selectFrom('colours').select(['id', 'product_id', 'name', 'hex']).where('product_id', 'in', ids).orderBy('sort_order').orderBy('id').execute(),
    db.selectFrom('product_sizes as ps').innerJoin('sizes as s', 's.id', 'ps.size_id').select(['ps.product_id', 's.id', 's.label']).where('ps.product_id', 'in', ids).orderBy('s.sort_order').execute(),
    db.selectFrom('stock').select(['product_id', 'colour_id', 'size_id', 'available']).where('product_id', 'in', ids).execute(),
  ]);
  const group = <T extends { product_id: number }>(list: T[]) => {
    const m = new Map<number, T[]>();
    for (const x of list) (m.get(x.product_id) ?? m.set(x.product_id, []).get(x.product_id)!).push(x);
    return m;
  };
  const photosBy = group(photos);
  const coloursBy = group(colours);
  const sizesBy = group(sizes);
  const stockBy = group(stock);

  return rows.map((r) => {
    const q = priceLine({ key: String(r.id), productId: r.id, categoryId: r.category_id, qty: 1, unitPriceCents: r.price_cents }, running);
    const promo = q.promotionId ? running.find((p) => p.id === q.promotionId) : undefined;
    const ph = photosBy.get(r.id) ?? [];
    const cols = coloursBy.get(r.id) ?? [];
    const st = stockBy.get(r.id) ?? [];
    // the card's main photo is a product shot: the cover, else the first product shot, else (only worn
    // photos exist) the first photo
    const cover = ph.find((p) => p.is_cover && p.kind === 'product') ?? ph.find((p) => p.kind === 'product') ?? ph[0];
    const left = (colourId: number | null, sizeId: number) => st.find((s) => s.colour_id === colourId && s.size_id === sizeId)?.available ?? 0;
    const inStock = (colourId: number | null) => st.some((s) => s.colour_id === colourId && s.available > 0);
    // quick add uses the colour the card shows, or the first colour still in stock. A product that has
    // colours never offers "no colour" (audit P3.3), whatever stock rows are left over.
    const shown = cover?.colour_id ?? null;
    const quickColour: number | null | undefined = cols.length
      ? shown !== null && cols.some((c) => c.id === shown) && inStock(shown)
        ? shown
        : cols.find((c) => inStock(c.id))?.id
      : inStock(null)
        ? null
        : undefined;
    // the hover photo (audit P3.13): a worn photo of the card's colour, then one that shows every colour,
    // then any worn photo, then another shot of the card's colour, then anything else
    const others = ph.filter((p) => p !== cover);
    const hover =
      others.find((p) => p.kind === 'lifestyle' && shown !== null && p.colour_id === shown) ??
      others.find((p) => p.kind === 'lifestyle' && p.colour_id === null) ??
      others.find((p) => p.kind === 'lifestyle') ??
      others.find((p) => p.colour_id === shown) ??
      others[0];
    // the picture of the colour quick add puts in the cart (audit P2.14): its own product shot, else the card's photo
    const quickPhoto = quickColour === undefined ? undefined : (ph.find((p) => p.kind === 'product' && p.colour_id === quickColour && quickColour !== null) ?? cover);
    const soldOut = !st.some((s) => s.available > 0);
    return {
      id: r.id,
      title: r.title,
      slug: r.slug,
      category: r.category_name,
      priceCents: q.unitCents,
      originalPriceCents: q.unitCents < r.price_cents ? r.price_cents : null,
      badge: promo ? (promo.kind === 'percent' ? `-${promo.value}%` : `-$${(r.price_cents - q.unitCents) / 100}`) : null,
      promotionEndsAt: promo?.endsAt ?? null,
      soldOut,
      image: cover ? imageUrls(cover.storage_key) : null,
      hoverImage: hover ? imageUrls(hover.storage_key) : null,
      hoverIsLifestyle: hover?.kind === 'lifestyle',
      colours: cols.slice(0, CARD_COLOURS).map((c) => ({ name: c.name, hex: c.hex })),
      colourCount: cols.length,
      quick:
        soldOut || quickColour === undefined
          ? null
          : {
              colourId: quickColour,
              colour: cols.find((c) => c.id === quickColour)?.name ?? '',
              image: quickPhoto ? imageUrls(quickPhoto.storage_key) : null,
              sizes: (sizesBy.get(r.id) ?? []).map((s) => ({ id: s.id, label: s.label, inStock: left(quickColour, s.id) > 0 })),
            },
    };
  });
}
