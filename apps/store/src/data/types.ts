export interface Images {
  small: string;
  medium: string;
  large: string;
}

export interface Card {
  id: number;
  title: string;
  slug: string;
  category?: string;
  priceCents: number;
  originalPriceCents: number | null;
  badge: string | null;
  promotionEndsAt: string | null;
  soldOut: boolean;
  image: Images | null;
}

export interface StoreConfig {
  store: { name: string; whatsappNumber: string; phone?: string; currency: string; contactEmail: string };
  /** info pages that exist (missing from an older server) */
  pages?: { slug: string; title: string }[];
  topBarText: string;
  freeDeliveryThresholdCents: number | null;
  categories: { id: number; parent_id: number | null; name: string; slug: string; image: Images | null }[];
  /** an item promotion is running, so the header shows Sale */
  saleOn: boolean;
  deliveryAreas: { id: number; name: string; fee_cents: number }[];
  sizes: { id: number; label: string; size_set_id: number }[];
  colours: { name: string; hex: string }[];
}

export interface Home {
  slides: { id: number; title: string; text: string | null; button_text: string | null; link_url: string | null; countdown_to: string | null; image: Images }[];
  /** full-width lifestyle photos between the sections (missing from an older server) */
  banners?: { id: number; title: string; text: string | null; button_text: string | null; link_url: string | null; image: Images }[];
  featured: Card[];
  promotions: { id: number; kind: 'percent' | 'fixed' | 'order_amount'; value: number; minOrderCents: number | null; target: string; endsAt: string | null }[];
  categories: { id: number; name: string; slug: string; product_count: number; image: Images | null }[];
}

export interface Product {
  id: number;
  title: string;
  slug: string;
  description: string | null;
  fabricCare: string | null;
  category: { name: string; slug: string };
  priceCents: number;
  originalPriceCents: number | null;
  badge: string | null;
  promotionEndsAt: string | null;
  sizes: { id: number; label: string }[];
  colours: { id: number; name: string; hex: string }[];
  availability: { colourId: number | null; sizeId: number; inStock: boolean; left: number | null }[];
  photos: { id: number; colourId: number | null; width: number; height: number; urls: Images }[];
  sizeGuide: { name: string; table: { columns: string[]; rows: { size: string; values: string[] }[] }; notes: string | null } | null;
  related: Card[];
}

export interface QuoteLine {
  productId: number;
  colourId: number | null;
  sizeId: number;
  title: string;
  colour: string;
  size: string;
  qty: number;
  unitPriceCents: number;
  originalUnitPriceCents: number;
  lineTotalCents: number;
}
export interface Quote {
  lines: QuoteLine[];
  subtotalCents: number;
  promoSavingsCents: number;
  orderOfferCents: number;
  code: { status: 'none' } | { status: 'applied'; discountCents: number; freeDelivery: boolean } | { status: 'rejected'; reason: string; message: string };
  deliveryFeeCents: number;
  totalCents: number;
  deliveryAreaChosen: boolean;
  problems: { productId: number; colourId: number | null; sizeId: number; qty?: number; available?: number; problem: 'unavailable' | 'not_enough_stock' }[];
}

export interface PlacedOrder {
  number: string;
  status: string;
  trackingToken: string;
  totalCents: number;
}

export interface Tracking {
  number: string;
  status: string;
  placed_at: string;
  firstName: string;
  area: string;
  subtotal_cents: number;
  promo_savings_cents: number;
  order_offer_cents: number;
  code_discount_cents: number;
  delivery_fee_cents: number;
  total_cents: number;
  items: { title: string; colour: string; size: string; qty: number; unit_price_cents: number; line_total_cents: number }[];
  history: { status: string; at: string }[];
}
