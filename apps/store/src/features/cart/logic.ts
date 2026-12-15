/** The cart's small decisions as pure functions (logic.test.ts). */
import type { Quote, QuoteLine } from '../../data/types.ts';

export const NEUTRAL_PHONE_NOTE = 'This code is checked against your number at checkout.';

/**
 * What to say about the promo code. A code tied to a phone number looks "wrong" in the cart drawer,
 * where no number is known yet: that is said neutrally, not as an error (P2.12).
 */
export function codeNote(q: Pick<Quote, 'code'> | undefined, phoneKnown: boolean): { tone: 'ok' | 'bad' | 'neutral'; text: string } | null {
  const c = q?.code;
  if (!c || c.status === 'none') return null;
  if (c.status === 'applied') return { tone: 'ok', text: '' };
  if (c.reason === 'wrong_phone' && !phoneKnown) return { tone: 'neutral', text: NEUTRAL_PHONE_NOTE };
  return { tone: 'bad', text: c.message };
}

/**
 * Where focus goes when a line is removed and its button disappears: the line that moved into its
 * place, else the one before it, else -1 (the drawer title, or the empty cart).
 */
export function focusIndexAfterRemove(countBefore: number, removedIndex: number): number {
  const left = countBefore - 1;
  if (left <= 0) return -1;
  return Math.min(removedIndex, left - 1);
}

/** The totals area's state: a failed quote is an error with a way out, not a blank (P2.11). */
export function quoteState(q: { data?: unknown; isError: boolean; isFetching: boolean }): 'ok' | 'loading' | 'error' {
  if (q.isError && !q.isFetching) return 'error';
  return q.data ? 'ok' : 'loading';
}

/** Pieces left in this size, when the server said and the shopper is at it (the "+" stops there). */
export function stockLimit(ql: Pick<QuoteLine, 'qty' | 'available'> | undefined, qty: number): { atLimit: boolean; left: number | null } {
  const left = ql?.available;
  if (left === undefined) return { atLimit: false, left: null };
  return { atLimit: qty >= left, left };
}

/**
 * BuyBox: how many more of this size one tap of Add can put in the cart. `left` is the stock the
 * product page showed (null when plenty); what the cart holds already is counted against it, and
 * against the cart's own limit.
 */
export function addableQty(left: number | null | undefined, inCart: number, perAdd = 10, cartMax = 20): number {
  const stock = left === null || left === undefined ? Infinity : left - inCart;
  return Math.max(0, Math.min(perAdd, stock, cartMax - inCart));
}
