export interface ProductDetail {
  id: number;
  title: string;
  slug: string;
  description: string | null;
  fabric_care: string | null;
  category_id: number;
  size_set_id: number;
  price_cents: number;
  cost_cents: number | null;
  status: 'draft' | 'published' | 'hidden';
  is_featured: boolean;
  size_guide_on: boolean;
  size_chart_id: number | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  sizes: { id: number; label: string; sort_order: number }[];
  colours: { id: number; name: string; hex: string; sort_order: number }[];
  photos: { id: number; colour_id: number | null; kind?: 'product' | 'lifestyle'; width: number; height: number; sort_order: number; is_cover: boolean; urls: { small: string; medium: string; large: string } }[];
  stock: { id: number; colour_id: number | null; size_id: number; on_hand: number; reserved: number; available: number }[];
  /** why the size set cannot change any more: stock above 0, or an order names this product; null = it can */
  size_set_lock?: 'stock' | 'orders' | null;
}

/** The reply to adding a colour: the product, and how much no-colour stock the first colour took over. */
export type ColourAdded = ProductDetail & { movedStock?: { colour: string; pieces: number } };

export interface ProductRow {
  id: number;
  title: string;
  slug: string;
  price_cents: number;
  status: 'draft' | 'published' | 'hidden';
  is_featured: boolean;
  updated_at: string;
  category: string;
  stock_available: number;
  cover: string | null;
}

/** A product list row with the stock figures the Stock page asks for (`stats=true`), over offered sizes. */
export interface StockRow extends ProductRow {
  stock_on_hand: number;
  stock_reserved: number;
  variant_count: number;
  variants_low: number;
  variants_out: number;
  colour_count: number;
  size_count: number;
}

export const STATUS_LABEL = { published: 'Published', draft: 'Draft', hidden: 'Hidden' } as const;
export const STATUS_TONE = { published: 'ok', draft: 'neutral', hidden: 'outline' } as const;
