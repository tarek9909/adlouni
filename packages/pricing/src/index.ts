/**
 * Pricing engine: turns a cart into a priced quote.
 *
 * Pure functions only (no I/O). The API runs this with fresh data for every
 * quote and again inside the order transaction, so the total a customer pays
 * is never computed in the browser. All amounts are integer cents.
 *
 * Rules (BRD section 15):
 *  1. Several item promotions on one item: the customer gets the single best one.
 *  2. A promo code applies after promotions, on the discounted prices; one per order.
 *  3. A fixed discount never takes an item or an order below 0.
 *  4. Order-level offers use the subtotal after promotions and before delivery.
 *  5. Delivery is never discounted unless the code is a free-delivery code
 *     (or the free-delivery threshold is reached).
 *  6. Percentages round half-up to the cent, once per unit price.
 */

export type PromotionKind = 'percent' | 'fixed' | 'order_amount';
export type PromotionTarget = 'products' | 'categories' | 'store';
export type CodeKind = 'percent' | 'fixed' | 'free_delivery';

export interface PromotionInput {
  id: number;
  kind: PromotionKind;
  /** percent 1-100, or cents */
  value: number;
  minOrderCents: number | null;
  target: PromotionTarget;
  productIds: readonly number[];
  categoryIds: readonly number[];
  startsAt: Date;
  endsAt: Date | null;
  isPaused: boolean;
}

export interface CodeInput {
  id: number;
  code: string;
  kind: CodeKind;
  value: number;
  minOrderCents: number | null;
  appliesTo: 'order' | 'categories';
  categoryIds: readonly number[];
  startsAt: Date | null;
  expiresAt: Date | null;
  maxUses: number | null;
  usedCount: number;
  maxUsesPerPhone: number | null;
  /** personal code: only this phone may use it */
  phone: string | null;
  status: 'active' | 'disabled' | 'expired';
  /** redemptions by the ordering phone that are not voided */
  usesByThisPhone: number;
}

export interface LineInput {
  /** caller-defined key, returned unchanged */
  key: string;
  productId: number;
  categoryId: number;
  qty: number;
  unitPriceCents: number;
}

export interface QuoteInput {
  lines: readonly LineInput[];
  promotions: readonly PromotionInput[];
  now: Date;
  /** null when no code was entered; undefined lookups are the caller's job (unknown code) */
  code: CodeInput | null;
  phone: string | null;
  deliveryFeeCents: number;
  freeDeliveryThresholdCents: number | null;
}

export interface QuotedLine {
  key: string;
  productId: number;
  qty: number;
  originalUnitCents: number;
  unitCents: number;
  lineTotalCents: number;
  savingsCents: number;
  promotionId: number | null;
}

export type CodeRejection =
  | 'disabled'
  | 'expired'
  | 'not_started'
  | 'used_up'
  | 'wrong_phone'
  | 'phone_limit'
  | 'min_order'
  | 'no_eligible_items';

export type CodeResult =
  | { status: 'none' }
  | { status: 'applied'; codeId: number; discountCents: number; freeDelivery: boolean }
  | { status: 'rejected'; codeId: number; reason: CodeRejection; minOrderCents?: number };

export interface Quote {
  lines: QuotedLine[];
  /** sum of line totals, after item promotions */
  subtotalCents: number;
  /** what promotions saved on items, shown to the customer */
  promoSavingsCents: number;
  orderOffer: { promotionId: number; discountCents: number } | null;
  code: CodeResult;
  deliveryFeeCents: number;
  /**
   * What the customer still has to add for free delivery, on the same base as the fee rule
   * (after promotions, the order offer and the code). 0 once the threshold is reached; null when
   * the idea does not apply (no threshold set, a free-delivery code, or an empty cart).
   */
  freeDeliveryRemainingCents: number | null;
  totalCents: number;
}

/** Round half-up for non-negative integers: discount = round(price * pct / 100). */
export function percentOf(amountCents: number, percent: number): number {
  return Math.floor((amountCents * percent + 50) / 100);
}

export function isPromotionRunning(p: Pick<PromotionInput, 'isPaused' | 'startsAt' | 'endsAt'>, now: Date): boolean {
  if (p.isPaused) return false;
  const t = now.getTime();
  return p.startsAt.getTime() <= t && (p.endsAt === null || p.endsAt.getTime() > t);
}

function promotionApplies(p: PromotionInput, line: LineInput): boolean {
  switch (p.target) {
    case 'store':
      return true;
    case 'products':
      return p.productIds.includes(line.productId);
    case 'categories':
      return p.categoryIds.includes(line.categoryId);
  }
}

function discountedUnit(p: PromotionInput, unit: number): number {
  if (p.kind === 'percent') return Math.max(0, unit - percentOf(unit, p.value));
  return Math.max(0, unit - p.value);
}

/** Earlier end wins a tie; open-ended promotions lose ties to dated ones; then lower id. */
function endsSooner(a: PromotionInput, b: PromotionInput): boolean {
  const ae = a.endsAt ? a.endsAt.getTime() : Number.POSITIVE_INFINITY;
  const be = b.endsAt ? b.endsAt.getTime() : Number.POSITIVE_INFINITY;
  if (ae !== be) return ae < be;
  return a.id < b.id;
}

export function priceLine(line: LineInput, running: readonly PromotionInput[]): QuotedLine {
  let best: PromotionInput | null = null;
  let bestUnit = line.unitPriceCents;
  for (const p of running) {
    if (p.kind === 'order_amount' || !promotionApplies(p, line)) continue;
    const unit = discountedUnit(p, line.unitPriceCents);
    if (unit < bestUnit || (unit === bestUnit && best !== null && endsSooner(p, best))) {
      if (unit < line.unitPriceCents) {
        best = p;
        bestUnit = unit;
      }
    }
  }
  return {
    key: line.key,
    productId: line.productId,
    qty: line.qty,
    originalUnitCents: line.unitPriceCents,
    unitCents: bestUnit,
    lineTotalCents: bestUnit * line.qty,
    savingsCents: (line.unitPriceCents - bestUnit) * line.qty,
    promotionId: best ? best.id : null,
  };
}

function checkCode(code: CodeInput, phone: string | null, now: Date): CodeRejection | null {
  const t = now.getTime();
  if (code.status === 'disabled') return 'disabled';
  if (code.status === 'expired' || (code.expiresAt !== null && code.expiresAt.getTime() <= t)) return 'expired';
  if (code.startsAt !== null && code.startsAt.getTime() > t) return 'not_started';
  if (code.maxUses !== null && code.usedCount >= code.maxUses) return 'used_up';
  if (code.phone !== null && code.phone !== phone) return 'wrong_phone';
  if (code.maxUsesPerPhone !== null && code.usesByThisPhone >= code.maxUsesPerPhone) return 'phone_limit';
  return null;
}

export function quote(input: QuoteInput): Quote {
  for (const l of input.lines) {
    if (!Number.isInteger(l.qty) || l.qty < 1) throw new RangeError(`qty must be a positive integer (line ${l.key})`);
    if (!Number.isInteger(l.unitPriceCents) || l.unitPriceCents < 0) throw new RangeError(`bad price (line ${l.key})`);
  }
  const running = input.promotions.filter((p) => isPromotionRunning(p, input.now));

  const lines = input.lines.map((l) => priceLine(l, running));
  const subtotal = lines.reduce((s, l) => s + l.lineTotalCents, 0);
  const promoSavings = lines.reduce((s, l) => s + l.savingsCents, 0);

  // Order-level offer: the largest saving whose minimum is reached
  let orderOffer: Quote['orderOffer'] = null;
  for (const p of running) {
    if (p.kind !== 'order_amount') continue;
    if (p.minOrderCents !== null && subtotal < p.minOrderCents) continue;
    const saving = Math.min(p.value, subtotal);
    if (saving > 0 && (orderOffer === null || saving > orderOffer.discountCents)) {
      orderOffer = { promotionId: p.id, discountCents: saving };
    }
  }
  const afterOffer = subtotal - (orderOffer?.discountCents ?? 0);

  // Promo code
  let code: CodeResult = { status: 'none' };
  let codeDiscount = 0;
  let freeDeliveryByCode = false;
  if (input.code) {
    const c = input.code;
    let reason = checkCode(c, input.phone, input.now);
    let eligible = afterOffer;
    if (!reason && c.appliesTo === 'categories') {
      const catLines = input.lines
        .map((l, i) => ({ l, q: lines[i]! }))
        .filter(({ l }) => c.categoryIds.includes(l.categoryId));
      eligible = Math.min(afterOffer, catLines.reduce((s, x) => s + x.q.lineTotalCents, 0));
      if (eligible === 0) reason = 'no_eligible_items';
    }
    if (!reason && c.minOrderCents !== null && afterOffer < c.minOrderCents) reason = 'min_order';
    if (reason) {
      code = reason === 'min_order'
        ? { status: 'rejected', codeId: c.id, reason, minOrderCents: c.minOrderCents ?? 0 }
        : { status: 'rejected', codeId: c.id, reason };
    } else {
      if (c.kind === 'percent') codeDiscount = percentOf(eligible, c.value);
      else if (c.kind === 'fixed') codeDiscount = Math.min(c.value, eligible);
      else freeDeliveryByCode = true;
      code = { status: 'applied', codeId: c.id, discountCents: codeDiscount, freeDelivery: freeDeliveryByCode };
    }
  }

  const goods = afterOffer - codeDiscount;
  const thresholdReached =
    input.freeDeliveryThresholdCents !== null && goods >= input.freeDeliveryThresholdCents;
  const deliveryFee = freeDeliveryByCode || thresholdReached || lines.length === 0 ? 0 : input.deliveryFeeCents;
  const freeDeliveryRemaining =
    input.freeDeliveryThresholdCents === null || freeDeliveryByCode || lines.length === 0 ? null : Math.max(0, input.freeDeliveryThresholdCents - goods);

  return {
    lines,
    subtotalCents: subtotal,
    promoSavingsCents: promoSavings,
    orderOffer,
    code,
    deliveryFeeCents: deliveryFee,
    freeDeliveryRemainingCents: freeDeliveryRemaining,
    totalCents: goods + deliveryFee,
  };
}

/** Human-readable reason for a rejected code, for the checkout page. */
export function codeRejectionMessage(r: CodeRejection, minOrderCents?: number): string {
  switch (r) {
    case 'disabled':
      return 'This code is no longer active.';
    case 'expired':
      return 'This code has expired.';
    case 'not_started':
      return 'This code is not active yet.';
    case 'used_up':
      return 'This code has already been used.';
    case 'wrong_phone':
      return 'This code belongs to a different phone number.';
    case 'phone_limit':
      return 'You have already used this code.';
    case 'min_order':
      return `This code needs an order of at least $${((minOrderCents ?? 0) / 100).toFixed(2)}.`;
    case 'no_eligible_items':
      return 'This code does not apply to the items in your cart.';
  }
}
