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
  /** shown on hover: a lifestyle photo when there is one, else the next product photo (newer servers) */
  hoverImage?: Images | null;
  hoverIsLifestyle?: boolean;
  /** colour dots (first six) and how many colours there are */
  colours?: { name: string; hex: string }[];
  colourCount?: number;
  /** quick add: the sizes of the colour the card shows; null when sold out */
  quick?: { colourId: number | null; colour: string; /** that colour's own photo, for the cart line */ image?: Card['image']; sizes: { id: number; label: string; inStock: boolean }[] } | null;
}

export interface Branch {
  name: string;
  address: string;
  hours: string;
  mapUrl: string;
}

export interface StoreConfig {
  store: { name: string; whatsappNumber: string; phone?: string; currency: string; contactEmail: string };
  /** info pages that exist (missing from an older server) */
  pages?: { slug: string; title: string }[];
  topBarText: string;
  /** the scrolling line above the header, set in the dashboard (missing from an older server) */
  band?: { messages: string[]; saleNote: boolean };
  freeDeliveryThresholdCents: number | null;
  categories: { id: number; parent_id: number | null; name: string; slug: string; blurb?: string | null; image: Images | null; /** a piece's photo, for categories without their own (missing from an older server) */ cover?: Images | null; /** published pieces, sub-categories included (missing from an older server) */ product_count?: number }[];
  /** the shop's branches (missing from an older server) */
  branches?: Branch[];
  /** an item promotion is running, so the header shows Sale */
  saleOn: boolean;
  deliveryAreas: { id: number; name: string; fee_cents: number }[];
  sizes: { id: number; label: string; size_set_id: number }[];
  colours: { name: string; hex: string }[];
}

export type SectionId = 'sale' | 'categories' | 'featured' | 'banners' | 'week' | 'spotlight' | 'story' | 'lookbook' | 'services' | 'statement';
export type Pic = { img: Images; alt: string };
export type HomeLink = { label: string; url: string };

/**
 * The most slides the home banner shows, in the owner's order (the dashboard says the same). A live slide
 * past this one is left out, so the dashboard counts the rest as "Not shown".
 */
export const MAX_HERO_SLIDES = 8;

/** The home page, all of it set in the dashboard (docs/home-dynamic-plan.md). */
export interface Home {
  /** the sections that show, in order (the banner is always first) */
  sections: SectionId[];
  hero: { video: { url: string; type: string } | null; poster: Images | null; eyebrow: string; showSeal: boolean };
  slides: { id: number; title: string; text: string | null; button_text: string | null; link_url: string | null; more: { label: string; to: string } | null; countdown_to: string | null; countdown_from?: string | null; image: Images }[];
  /** full-width lifestyle photos between the sections */
  banners: { id: number; title: string; text: string | null; button_text: string | null; link_url: string | null; image: Images }[];
  featured: Card[];
  promotions: { id: number; kind: 'percent' | 'fixed' | 'order_amount'; value: number; minOrderCents: number | null; target: string; endsAt: string | null }[];
  categories: { id: number; parent_id?: number | null; name: string; slug: string; blurb?: string | null; product_count: number; image: Images | null; cover?: Images | null }[];
  pieceOfWeek: { product: Product; colourId: number | null; eyebrow: string; title: string | null; text: string | null; photo: Pic | null } | null;
  spotlight: { category: Home['categories'][number]; items: Card[]; photo: Pic | null; eyebrow: string; button: string } | null;
  lookbook: { id: number; image: Images; product: { title: string; slug: string; priceCents: number } }[];
  copy: {
    sale: { button: string };
    categories: { eyebrow: string; title: string; linkLabel: string };
    featured: { eyebrow: string; title: string };
    lookbook: { eyebrow: string; title: string; hint: string };
    story: { eyebrow: string; title: string; text: string; photo1: Pic | null; photo2: Pic | null; figures: { label: string; value: string }[]; button: (HomeLink & { icon: 'play' | 'arrow' }) | null };
    services: { icon: string; title: string; text: string }[];
    statement: { eyebrow: string; sentence: string; pill1: Images | null; pill2: Images | null; link: HomeLink | null; signature: string };
  };
  seo: { title: string; description: string };
}

export interface Product {
  id: number;
  title: string;
  slug: string;
  description: string | null;
  fabricCare: string | null;
  /** the nearest category the store shows; null when none of them is shown */
  category: { name: string; slug: string } | null;
  priceCents: number;
  originalPriceCents: number | null;
  badge: string | null;
  promotionEndsAt: string | null;
  sizes: { id: number; label: string }[];
  colours: { id: number; name: string; hex: string }[];
  availability: { colourId: number | null; sizeId: number; inStock: boolean; left: number | null }[];
  photos: { id: number; colourId: number | null; kind?: 'product' | 'lifestyle'; width: number; height: number; urls: Images }[];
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
  /** pieces in stock for this size (missing from an older server) */
  available?: number;
}
export interface Quote {
  lines: QuoteLine[];
  subtotalCents: number;
  promoSavingsCents: number;
  orderOfferCents: number;
  code: { status: 'none' } | { status: 'applied'; discountCents: number; freeDelivery: boolean } | { status: 'rejected'; reason: string; message: string };
  deliveryFeeCents: number;
  /** what is still missing for free delivery: 0 once reached, null when it does not apply (missing from an older server) */
  freeDeliveryRemainingCents?: number | null;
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
  items: { title: string; colour: string; size: string; qty: number; unit_price_cents: number; line_total_cents: number; /** a small photo of the piece (missing from an older server) */ image?: string | null }[];
  history: { status: string; at: string }[];
}
