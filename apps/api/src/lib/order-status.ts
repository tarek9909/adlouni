/**
 * The one list of order statuses that count as sales. Cancelled and refused orders never became
 * revenue. Returned orders stay in the list: their sale is counted on the day it was placed and
 * the refund is taken off on the day of the return (returns.refund_cents), so the books show
 * what happened when. Reports, the promotion figures and marketing all import this.
 */
export const COUNTED_STATUSES = ['new', 'confirmed', 'shipped', 'delivered', 'returned'] as const;
export type CountedStatus = (typeof COUNTED_STATUSES)[number];

/** An order that counts toward revenue: a counted status, and not a free exchange order. */
export function isRevenueOrder(o: { status: string; exchange_of_order_id?: number | null; exchangeOfOrderId?: number | null }): boolean {
  if (!(COUNTED_STATUSES as readonly string[]).includes(o.status)) return false;
  return (o.exchange_of_order_id ?? o.exchangeOfOrderId ?? null) === null;
}
