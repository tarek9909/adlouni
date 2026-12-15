import { describe, expect, it } from 'vitest';
import { codeRejectionMessage, isPromotionRunning, percentOf, quote, type CodeInput, type PromotionInput, type QuoteInput } from './index.ts';

const NOW = new Date('2026-12-03T12:00:00Z');
const past = new Date('2026-12-01T00:00:00Z');
const future = new Date('2026-12-07T23:59:00Z');

const promo = (p: Partial<PromotionInput> & Pick<PromotionInput, 'id' | 'kind' | 'value'>): PromotionInput => ({
  minOrderCents: null,
  target: 'store',
  productIds: [],
  categoryIds: [],
  startsAt: past,
  endsAt: null,
  isPaused: false,
  ...p,
});

const code = (c: Partial<CodeInput> & Pick<CodeInput, 'kind' | 'value'>): CodeInput => ({
  id: 1,
  code: 'THANKS-AB12',
  minOrderCents: null,
  appliesTo: 'order',
  categoryIds: [],
  startsAt: null,
  expiresAt: null,
  maxUses: null,
  usedCount: 0,
  maxUsesPerPhone: null,
  phone: null,
  status: 'active',
  usesByThisPhone: 0,
  ...c,
});

const base = (over: Partial<QuoteInput> = {}): QuoteInput => ({
  lines: [
    { key: 'hoodie-L', productId: 1, categoryId: 10, qty: 1, unitPriceCents: 4000 },
    { key: 'tee-M', productId: 2, categoryId: 20, qty: 2, unitPriceCents: 1400 },
  ],
  promotions: [],
  now: NOW,
  code: null,
  phone: '+96170123456',
  deliveryFeeCents: 400,
  freeDeliveryThresholdCents: null,
  ...over,
});

describe('percentOf', () => {
  it('rounds half up to the cent', () => {
    expect(percentOf(4000, 20)).toBe(800);
    expect(percentOf(1999, 15)).toBe(300); // 299.85 -> 300
    expect(percentOf(1, 50)).toBe(1); // 0.5 -> 1
    expect(percentOf(1, 49)).toBe(0); // 0.49 -> 0
    expect(percentOf(0, 30)).toBe(0);
  });
});

describe('promotion windows', () => {
  it('runs between start and end, not when paused', () => {
    expect(isPromotionRunning({ isPaused: false, startsAt: past, endsAt: future }, NOW)).toBe(true);
    expect(isPromotionRunning({ isPaused: true, startsAt: past, endsAt: future }, NOW)).toBe(false);
    expect(isPromotionRunning({ isPaused: false, startsAt: future, endsAt: null }, NOW)).toBe(false);
    expect(isPromotionRunning({ isPaused: false, startsAt: past, endsAt: null }, NOW)).toBe(true);
  });
  it('ends exactly at ends_at and starts exactly at starts_at', () => {
    expect(isPromotionRunning({ isPaused: false, startsAt: NOW, endsAt: null }, NOW)).toBe(true);
    expect(isPromotionRunning({ isPaused: false, startsAt: past, endsAt: NOW }, NOW)).toBe(false);
  });
});

describe('no promotions, no code', () => {
  it('sums lines and adds delivery', () => {
    const q = quote(base());
    expect(q.subtotalCents).toBe(6800);
    expect(q.promoSavingsCents).toBe(0);
    expect(q.deliveryFeeCents).toBe(400);
    expect(q.totalCents).toBe(7200);
    expect(q.code).toEqual({ status: 'none' });
  });
  it('charges no delivery for an empty cart', () => {
    expect(quote(base({ lines: [] })).totalCents).toBe(0);
  });
  it('refuses bad quantities and prices', () => {
    expect(() => quote(base({ lines: [{ key: 'x', productId: 1, categoryId: 1, qty: 0, unitPriceCents: 100 }] }))).toThrow(RangeError);
    expect(() => quote(base({ lines: [{ key: 'x', productId: 1, categoryId: 1, qty: 1.5, unitPriceCents: 100 }] }))).toThrow(RangeError);
    expect(() => quote(base({ lines: [{ key: 'x', productId: 1, categoryId: 1, qty: 1, unitPriceCents: -1 }] }))).toThrow(RangeError);
  });
});

describe('rule 1: best single promotion per item, never stacked', () => {
  it('applies a category percentage only to that category', () => {
    const q = quote(base({ promotions: [promo({ id: 7, kind: 'percent', value: 20, target: 'categories', categoryIds: [10] })] }));
    expect(q.lines[0]).toMatchObject({ unitCents: 3200, savingsCents: 800, promotionId: 7 });
    expect(q.lines[1]).toMatchObject({ unitCents: 1400, promotionId: null });
    expect(q.subtotalCents).toBe(6000);
    expect(q.promoSavingsCents).toBe(800);
  });
  it('picks the better of two overlapping promotions and does not stack them', () => {
    const q = quote(base({
      promotions: [
        promo({ id: 1, kind: 'percent', value: 20, target: 'store' }), // 4000 -> 3200
        promo({ id: 2, kind: 'fixed', value: 1000, target: 'products', productIds: [1] }), // 4000 -> 3000
      ],
    }));
    expect(q.lines[0]).toMatchObject({ unitCents: 3000, promotionId: 2 });
    expect(q.lines[1]).toMatchObject({ unitCents: 1120, promotionId: 1 }); // 1400 - 280
  });
  it('breaks a tie with the promotion that ends first', () => {
    const q = quote(base({
      promotions: [
        promo({ id: 1, kind: 'percent', value: 25, endsAt: null }),
        promo({ id: 2, kind: 'fixed', value: 1000, endsAt: future, target: 'products', productIds: [1] }),
      ],
    }));
    expect(q.lines[0]).toMatchObject({ unitCents: 3000, promotionId: 2 });
  });
  it('ignores paused, future and ended promotions', () => {
    const q = quote(base({
      promotions: [
        promo({ id: 1, kind: 'percent', value: 50, isPaused: true }),
        promo({ id: 2, kind: 'percent', value: 50, startsAt: future }),
        promo({ id: 3, kind: 'percent', value: 50, startsAt: new Date('2026-11-01'), endsAt: past }),
      ],
    }));
    expect(q.promoSavingsCents).toBe(0);
  });
});

describe('rule 3: never below zero', () => {
  it('floors a fixed item discount at 0', () => {
    const q = quote(base({ promotions: [promo({ id: 1, kind: 'fixed', value: 99999 })] }));
    expect(q.lines.every((l) => l.unitCents === 0)).toBe(true);
    expect(q.subtotalCents).toBe(0);
    expect(q.totalCents).toBe(400);
  });
  it('floors a fixed code at the eligible amount', () => {
    const q = quote(base({ code: code({ kind: 'fixed', value: 99999 }) }));
    expect(q.code).toMatchObject({ status: 'applied', discountCents: 6800 });
    expect(q.totalCents).toBe(400);
  });
});

describe('rule 4: order-level offers', () => {
  const offer = promo({ id: 9, kind: 'order_amount', value: 2000, minOrderCents: 10000 });
  it('does not apply below the minimum', () => {
    expect(quote(base({ promotions: [offer] })).orderOffer).toBeNull();
  });
  it('applies on the subtotal after item promotions', () => {
    const lines = [{ key: 'a', productId: 1, categoryId: 10, qty: 3, unitPriceCents: 4000 }];
    const withItem = quote(base({ lines, promotions: [offer, promo({ id: 1, kind: 'percent', value: 20 })] }));
    // 3 x 3200 = 9600 < 10000 -> no offer
    expect(withItem.orderOffer).toBeNull();
    const without = quote(base({ lines, promotions: [offer] }));
    expect(without.orderOffer).toEqual({ promotionId: 9, discountCents: 2000 });
    expect(without.totalCents).toBe(12000 - 2000 + 400);
  });
  it('picks the larger of two offers', () => {
    const lines = [{ key: 'a', productId: 1, categoryId: 10, qty: 5, unitPriceCents: 4000 }];
    const q = quote(base({ lines, promotions: [offer, promo({ id: 10, kind: 'order_amount', value: 3000, minOrderCents: 15000 })] }));
    expect(q.orderOffer).toEqual({ promotionId: 10, discountCents: 3000 });
  });
});

describe('rule 2: one code, after promotions', () => {
  it('applies a percentage code on discounted prices', () => {
    const q = quote(base({
      promotions: [promo({ id: 1, kind: 'percent', value: 20, target: 'categories', categoryIds: [10] })],
      code: code({ kind: 'percent', value: 10 }),
    }));
    // subtotal 3200 + 2800 = 6000; 10% = 600
    expect(q.code).toMatchObject({ status: 'applied', discountCents: 600 });
    expect(q.totalCents).toBe(6000 - 600 + 400);
  });
  it('applies after the order offer', () => {
    const lines = [{ key: 'a', productId: 1, categoryId: 10, qty: 3, unitPriceCents: 4000 }];
    const q = quote(base({
      lines,
      promotions: [promo({ id: 9, kind: 'order_amount', value: 2000, minOrderCents: 10000 })],
      code: code({ kind: 'percent', value: 10 }),
    }));
    expect(q.code).toMatchObject({ status: 'applied', discountCents: 1000 }); // 10% of 10000
    expect(q.totalCents).toBe(12000 - 2000 - 1000 + 400);
  });
  it('limits a category code to its categories', () => {
    const q = quote(base({ code: code({ kind: 'percent', value: 50, appliesTo: 'categories', categoryIds: [20] }) }));
    expect(q.code).toMatchObject({ status: 'applied', discountCents: 1400 }); // 50% of 2800
  });
  it('rejects a category code with no matching items', () => {
    const q = quote(base({ code: code({ kind: 'percent', value: 50, appliesTo: 'categories', categoryIds: [99] }) }));
    expect(q.code).toMatchObject({ status: 'rejected', reason: 'no_eligible_items' });
    expect(q.totalCents).toBe(7200);
  });
});

describe('rule 5: delivery', () => {
  it('free-delivery code removes the fee only', () => {
    const q = quote(base({ code: code({ kind: 'free_delivery', value: 0 }) }));
    expect(q.code).toMatchObject({ status: 'applied', discountCents: 0, freeDelivery: true });
    expect(q.deliveryFeeCents).toBe(0);
    expect(q.totalCents).toBe(6800);
  });
  it('threshold is checked after discounts', () => {
    expect(quote(base({ freeDeliveryThresholdCents: 6800 })).deliveryFeeCents).toBe(0);
    expect(quote(base({ freeDeliveryThresholdCents: 6800, code: code({ kind: 'fixed', value: 100 }) })).deliveryFeeCents).toBe(400);
  });
});

describe('free delivery remaining (P2.8)', () => {
  // base cart: subtotal 6800
  it('is threshold minus the goods after discounts, with a code or a sale', () => {
    const q = quote(base({ freeDeliveryThresholdCents: 10000, code: code({ kind: 'fixed', value: 500 }) }));
    expect(q.freeDeliveryRemainingCents).toBe(10000 - 6300);
    const o = quote(base({ freeDeliveryThresholdCents: 10000, promotions: [promo({ id: 1, kind: 'percent', value: 50 })] }));
    expect(o.freeDeliveryRemainingCents).toBe(10000 - 3400);
  });
  it('is null with a free-delivery code, with no threshold, or with an empty cart', () => {
    expect(quote(base({ freeDeliveryThresholdCents: 10000, code: code({ kind: 'free_delivery', value: 0 }) })).freeDeliveryRemainingCents).toBeNull();
    expect(quote(base({ freeDeliveryThresholdCents: null })).freeDeliveryRemainingCents).toBeNull();
    expect(quote(base({ freeDeliveryThresholdCents: 10000, lines: [] })).freeDeliveryRemainingCents).toBeNull();
  });
  it('is 0 at or above the threshold, and agrees with the fee rule', () => {
    const at = quote(base({ freeDeliveryThresholdCents: 6800 }));
    expect(at.freeDeliveryRemainingCents).toBe(0);
    expect(at.deliveryFeeCents).toBe(0);
    expect(quote(base({ freeDeliveryThresholdCents: 5000 })).freeDeliveryRemainingCents).toBe(0);
    // a code that pulls the goods under the threshold brings the hint back, and the fee with it
    const under = quote(base({ freeDeliveryThresholdCents: 6800, code: code({ kind: 'fixed', value: 100 }) }));
    expect(under.freeDeliveryRemainingCents).toBe(100);
    expect(under.deliveryFeeCents).toBe(400);
  });
});

describe('code rejections, each with its reason', () => {
  const cases: Array<[string, Partial<CodeInput>, string]> = [
    ['disabled', { status: 'disabled' }, 'disabled'],
    ['expired status', { status: 'expired' }, 'expired'],
    ['expired by date', { expiresAt: past }, 'expired'],
    ['expires exactly now', { expiresAt: NOW }, 'expired'],
    ['not started', { startsAt: future }, 'not_started'],
    ['used up', { maxUses: 1, usedCount: 1 }, 'used_up'],
    ['wrong phone', { phone: '+96170000000' }, 'wrong_phone'],
    ['phone limit', { maxUsesPerPhone: 1, usesByThisPhone: 1 }, 'phone_limit'],
    ['min order', { minOrderCents: 10000 }, 'min_order'],
  ];
  for (const [name, over, reason] of cases) {
    it(name, () => {
      const q = quote(base({ code: code({ kind: 'percent', value: 10, ...over }) }));
      expect(q.code).toMatchObject({ status: 'rejected', reason });
      expect(q.totalCents).toBe(7200);
    });
  }
  it('accepts a personal code for its own phone', () => {
    expect(quote(base({ code: code({ kind: 'percent', value: 10, phone: '+96170123456' }) })).code.status).toBe('applied');
  });
  it('explains every rejection in plain words', () => {
    expect(codeRejectionMessage('min_order', 10000)).toContain('$100.00');
    expect(codeRejectionMessage('wrong_phone')).toMatch(/different phone/);
  });
});

describe('invariant: total = subtotal - offer - code + delivery (matches ck_orders_total)', () => {
  it('holds over many random carts', () => {
    let seed = 42;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let i = 0; i < 2000; i++) {
      const lines = Array.from({ length: 1 + rnd(4) }, (_, k) => ({
        key: String(k), productId: 1 + rnd(5), categoryId: 10 + rnd(3), qty: 1 + rnd(3), unitPriceCents: 100 + rnd(20000),
      }));
      const promotions = [
        promo({ id: 1, kind: 'percent', value: 1 + rnd(100), target: 'categories', categoryIds: [10 + rnd(3)] }),
        promo({ id: 2, kind: 'fixed', value: rnd(5000), target: 'products', productIds: [1 + rnd(5)] }),
        promo({ id: 3, kind: 'order_amount', value: 1 + rnd(3000), minOrderCents: rnd(30000) }),
      ].filter((p) => p.value > 0);
      const kinds = ['percent', 'fixed', 'free_delivery'] as const;
      const kind = kinds[rnd(3)]!;
      const q = quote(base({
        lines, promotions,
        code: code({ kind, value: kind === 'percent' ? 1 + rnd(100) : kind === 'fixed' ? 1 + rnd(9000) : 0, minOrderCents: rnd(2) ? null : rnd(20000) }),
        freeDeliveryThresholdCents: rnd(2) ? null : rnd(20000),
      }));
      const offer = q.orderOffer?.discountCents ?? 0;
      const codeOff = q.code.status === 'applied' ? q.code.discountCents : 0;
      expect(q.totalCents + offer + codeOff).toBe(q.subtotalCents + q.deliveryFeeCents);
      expect(q.totalCents).toBeGreaterThanOrEqual(0);
      for (const l of q.lines) {
        expect(l.unitCents).toBeLessThanOrEqual(l.originalUnitCents);
        expect(l.lineTotalCents).toBe(l.qty * l.unitCents);
      }
    }
  });
});
