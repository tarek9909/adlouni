export type Status = 'new' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled' | 'refused' | 'returned';
export const STATUSES: Status[] = ['new', 'confirmed', 'shipped', 'delivered', 'cancelled', 'refused', 'returned'];

export interface OrderRow {
  id: number;
  number: string;
  name: string;
  phone: string;
  status: Status;
  total_cents: number;
  placed_at: string;
  /** when the order last changed: the move's If-Match (see etagOfRow) */
  updated_at?: string;
  item_count: number;
  /** up to four line photos (small URLs) */
  thumbs: string[];
}

export interface OrderItem {
  id: number;
  product_id: number;
  colour_id: number | null;
  size_id: number;
  title_snapshot: string;
  colour_snapshot: string;
  size_snapshot: string;
  qty: number;
  unit_price_cents: number;
  original_price_cents: number;
  line_total_cents: number;
  promotion_id: number | null;
  /** the line's colour photo, else the product cover; null when the product has no photos */
  photo: string | null;
  /** how many units earlier returns already took back */
  returnedQty?: number;
}

/** The ETag the API sends for a row: W/"<updated_at in ms>" (a value that already is one is kept). */
export const etagOfRow = (updatedAt: string | null | undefined): string | null => {
  if (!updatedAt) return null;
  if (updatedAt.startsWith('W/')) return updatedAt;
  const ms = Date.parse(updatedAt);
  return Number.isNaN(ms) ? null : `W/"${ms}"`;
};

export interface ReturnItem {
  order_item_id: number;
  title: string;
  colour: string | null;
  size: string | null;
  qty: number;
  restocked: boolean | number;
  backToStock?: boolean;
  refund_cents?: number;
}
export interface OrderReturn {
  id: number;
  kind: 'return' | 'exchange';
  reason: string | null;
  replacement_order_id: number | null;
  created_at: string;
  refund_cents?: number;
  items?: ReturnItem[];
}

/** Moves the API allows from each status (same table as the server's TRANSITIONS). */
export const TRANSITIONS: Record<Status, Status[]> = {
  new: ['confirmed', 'cancelled'],
  confirmed: ['shipped', 'cancelled'],
  shipped: ['delivered', 'refused'],
  // delivered -> returned only through "Record a return" (it asks which items came back)
  delivered: [],
  cancelled: [],
  refused: [],
  returned: [],
};

export interface OrderDetail {
  id: number;
  number: string;
  customer_id: number;
  phone: string;
  name: string;
  area_id: number;
  area_name: string;
  /** the address parts joined into one line (orders placed before the parts existed have only this) */
  address: string;
  street: string | null;
  building: string | null;
  floor: string | null;
  reference_point: string | null;
  note: string | null;
  subtotal_cents: number;
  promo_savings_cents: number;
  order_offer_cents: number;
  code_id: number | null;
  code: string | null;
  code_discount_cents: number;
  delivery_fee_cents: number;
  total_cents: number;
  status: Status;
  courier_name: string | null;
  courier_note: string | null;
  exchange_of_order_id: number | null;
  placed_at: string;
  confirmed_at: string | null;
  shipped_at: string | null;
  delivered_at: string | null;
  closed_at: string | null;
  updated_at: string;
  items: OrderItem[];
  history: { from_status: Status | null; to_status: Status; reason: string | null; actor_type: string; actor_name: string | null; created_at: string }[];
  customer: { id: number; name: string; phone: string; email: string | null; email_opt_out_at?: string | null; order_count: number; delivered_count: number; refused_count: number; is_blocked: boolean } | null;
  rewardCodes: { id: number; code: string; kind: 'percent' | 'fixed' | 'free_delivery'; value: number; expires_at: string | null; sent_at: string | null; used_count: number; status: string }[];
  returns: OrderReturn[];
  allowedMoves: Status[];
}

export const rewardText = (kind: string, value: number) => (kind === 'percent' ? `${value}% off` : kind === 'fixed' ? `$${(value / 100).toFixed(value % 100 ? 2 : 0)} off` : 'Free delivery');
