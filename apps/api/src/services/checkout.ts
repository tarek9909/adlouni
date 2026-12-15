/**
 * Cart quotes and order placement (TRD section 12, backend plan section 12).
 *
 * Concurrency design:
 *  - Stock is reserved with one conditional UPDATE per line
 *      UPDATE stock SET reserved = reserved + q WHERE id = ? AND available >= q
 *    so MySQL's row lock decides who gets the last unit; 0 rows updated = sold out.
 *  - Lines are reserved in ascending stock.id order so two carts with the same items
 *    lock rows in the same order and cannot deadlock each other; a deadlock from any
 *    other cause is retried once (withTx).
 *  - The promo code row is locked (SELECT ... FOR UPDATE) before its per-phone count is
 *    read, so two simultaneous orders cannot both use a single-use code.
 *  - The order is re-priced inside the transaction; if the total differs from what the
 *    customer saw, nothing is saved and the new quote is returned.
 *  - The Idempotency-Key is a unique column: a repeated request returns the first order. The
 *    order body's fingerprint is stored with it: the same key with a different body is a 409.
 */
import { codeRejectionMessage, quote, type LineInput, type Quote } from '@adlouni/pricing';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import { z } from 'zod';
import { db, isDuplicateKey, withTx, type Db, type Tx } from '../db/index.ts';
import { addressColumns, checkAddress, composeAddress, noAddressColumns, OptionalAddressParts, partsOf } from '../lib/address.ts';
import { logActivity } from '../lib/audit.ts';
import { cache, TAGS } from '../lib/cache.ts';
import { AppError, badRequest, conflict, unprocessable } from '../lib/errors.ts';
import { sendMail } from '../lib/notify.ts';
import { getSettings } from '../lib/settings.ts';
import { formatMoney, normalizePhone, randomString } from '../lib/util.ts';
import { config } from '../config.ts';
import { loadCode, loadPromotions } from './promotions-data.ts';

const Item = z.object({
  productId: z.number().int().positive(),
  colourId: z.number().int().positive().nullable(),
  sizeId: z.number().int().positive(),
  qty: z.number().int().min(1).max(100),
});

export const QuoteBody = z.object({
  items: z.array(Item).min(1).max(50),
  areaId: z.number().int().positive().optional(),
  code: z.string().trim().max(40).optional(),
  phone: z.string().trim().max(30).optional(),
});

export const OrderBody = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(6).max(30),
  areaId: z.number().int().positive(),
  /** the address in parts (Street, Building, Floor, Reference point; the region is the area) */
  ...OptionalAddressParts,
  /** the old single address field, still taken from a store page opened before the change */
  address: z.string().trim().min(5).max(500).optional(),
  /** optional: offers and promo codes by email (an empty field is left out) */
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(190)
    .transform((v) => v || undefined)
    .pipe(z.string().email('Enter a valid email, or leave it empty.').optional())
    .optional(),
  note: z.string().trim().max(500).optional(),
  items: z.array(Item).min(1).max(50),
  code: z.string().trim().max(40).optional(),
  /** the total the customer was shown; a different total means prices changed */
  expectedTotalCents: z.number().int().min(0).optional(),
  /** honeypot: real customers never fill it (CH-11) */
  website: z.string().max(200).optional(),
  /** ms since the checkout page opened; under 2 s is a bot */
  fillMs: z.number().int().min(0).optional(),
}).superRefine(checkAddress(true));

interface Variant {
  stockId: number;
  productId: number;
  colourId: number | null;
  sizeId: number;
  qty: number;
  title: string;
  colour: string;
  size: string;
  categoryId: number;
  priceCents: number;
  available: number;
}

/** Merges repeated lines and loads product, colour, size and stock for each. */
async function resolveItems(q: Db | Tx, items: z.infer<typeof Item>[]): Promise<{ variants: Variant[]; missing: z.infer<typeof Item>[] }> {
  const merged = new Map<string, z.infer<typeof Item>>();
  for (const it of items) {
    const k = `${it.productId}:${it.colourId}:${it.sizeId}`;
    const prev = merged.get(k);
    merged.set(k, prev ? { ...prev, qty: prev.qty + it.qty } : { ...it });
  }
  const list = [...merged.values()];
  const rows = await q
    .selectFrom('stock as s')
    .innerJoin('products as p', 'p.id', 's.product_id')
    .leftJoin('colours as c', 'c.id', 's.colour_id')
    .innerJoin('sizes as z', 'z.id', 's.size_id')
    .select(['s.id as stock_id', 's.product_id', 's.colour_id', 's.size_id', 's.available', 'p.title', 'p.price_cents', 'p.category_id', 'c.name as colour', 'z.label as size'])
    .where('p.status', '=', 'published')
    .where((eb) => eb.or(list.map((it) => eb.and([eb('s.product_id', '=', it.productId), it.colourId === null ? eb('s.colour_id', 'is', null) : eb('s.colour_id', '=', it.colourId), eb('s.size_id', '=', it.sizeId)]))))
    .execute();
  const byKey = new Map(rows.map((r) => [`${r.product_id}:${r.colour_id}:${r.size_id}`, r]));
  const variants: Variant[] = [];
  const missing: z.infer<typeof Item>[] = [];
  for (const it of list) {
    const r = byKey.get(`${it.productId}:${it.colourId}:${it.sizeId}`);
    if (!r) {
      missing.push(it);
      continue;
    }
    variants.push({
      stockId: r.stock_id,
      productId: r.product_id,
      colourId: r.colour_id,
      sizeId: r.size_id,
      qty: it.qty,
      title: r.title,
      colour: r.colour ?? '',
      size: r.size,
      categoryId: r.category_id,
      priceCents: r.price_cents,
      available: r.available,
    });
  }
  // fixed lock order: ascending stock id
  variants.sort((a, b) => a.stockId - b.stockId);
  return { variants, missing };
}

const toLineInputs = (v: Variant[]): LineInput[] =>
  v.map((x) => ({ key: String(x.stockId), productId: x.productId, categoryId: x.categoryId, qty: x.qty, unitPriceCents: x.priceCents }));

function presentQuote(v: Variant[], q: Quote) {
  return {
    lines: q.lines.map((l) => {
      const x = v.find((y) => String(y.stockId) === l.key)!;
      return {
        productId: x.productId,
        colourId: x.colourId,
        sizeId: x.sizeId,
        title: x.title,
        colour: x.colour,
        size: x.size,
        qty: l.qty,
        unitPriceCents: l.unitCents,
        originalUnitPriceCents: l.originalUnitCents,
        lineTotalCents: l.lineTotalCents,
        // pieces in stock in this size: the cart stops "+" there instead of waiting for a complaint
        available: Math.max(0, x.available),
      };
    }),
    subtotalCents: q.subtotalCents,
    promoSavingsCents: q.promoSavingsCents,
    orderOfferCents: q.orderOffer?.discountCents ?? 0,
    code:
      q.code.status === 'applied'
        ? { status: 'applied' as const, discountCents: q.code.discountCents, freeDelivery: q.code.freeDelivery }
        : q.code.status === 'rejected'
          ? { status: 'rejected' as const, reason: q.code.reason, message: codeRejectionMessage(q.code.reason, q.code.minOrderCents) }
          : { status: 'none' as const },
    deliveryFeeCents: q.deliveryFeeCents,
    freeDeliveryRemainingCents: q.freeDeliveryRemainingCents,
    totalCents: q.totalCents,
  };
}

export async function quoteCart(body: z.infer<typeof QuoteBody>) {
  const settings = await getSettings();
  const phone = body.phone ? normalizePhone(body.phone, settings.store.defaultCountryCode) : null;
  // independent reads: one round trip instead of four in a row
  const [{ variants, missing }, area, { promotions }, code] = await Promise.all([
    resolveItems(db, body.items),
    body.areaId ? db.selectFrom('delivery_areas').select(['id', 'fee_cents']).where('id', '=', body.areaId).where('is_active', '=', 1).executeTakeFirst() : undefined,
    loadPromotions(),
    body.code ? loadCode(db, body.code, phone) : null,
  ]);
  const q = quote({
    lines: toLineInputs(variants),
    promotions,
    now: new Date(),
    code,
    phone,
    deliveryFeeCents: area?.fee_cents ?? 0,
    freeDeliveryThresholdCents: settings.freeDeliveryThresholdCents,
  });
  const out = presentQuote(variants, q);
  return {
    ...out,
    code: body.code && !code ? { status: 'rejected' as const, reason: 'not_found', message: 'This code does not exist.' } : out.code,
    deliveryAreaChosen: Boolean(area),
    // nothing to save when the chosen region already ships free
    freeDeliveryRemainingCents: area && area.fee_cents === 0 ? null : out.freeDeliveryRemainingCents,
    problems: [
      ...missing.map((m) => ({ ...m, problem: 'unavailable' as const })),
      ...variants.filter((v) => v.available < v.qty).map((v) => ({ productId: v.productId, colourId: v.colourId, sizeId: v.sizeId, qty: v.qty, available: Math.max(0, v.available), problem: 'not_enough_stock' as const })),
    ],
  };
}

/* ------------------------------ placing orders ------------------------------ */

// Order spam guard: at most 5 different orders per phone number per 10 minutes, per API instance.
// Retries of the same order (same Idempotency-Key) do not count again.
const recentByPhone = new Map<string, Map<string, number>>();
function allowPhone(phone: string, key: string): boolean {
  const now = Date.now();
  const keys = recentByPhone.get(phone) ?? new Map<string, number>();
  for (const [k, t] of keys) if (now - t >= 10 * 60_000) keys.delete(k);
  if (keys.has(key)) return true;
  if (keys.size >= 5) return false;
  keys.set(key, now);
  recentByPhone.set(phone, keys);
  if (recentByPhone.size > 10_000) recentByPhone.clear();
  return true;
}
export const _resetPhoneLimiter = () => recentByPhone.clear();

/** Minimum time between opening checkout and placing the order (the anti-bot rule). */
export const MIN_FILL_MS = 2000;

/**
 * A fingerprint of what the shopper asked for (who, where, which pieces, which code), stored with the
 * Idempotency-Key. Timing, the honeypot and the expected total are left out: they differ between
 * honest retries of the same order.
 */
export function orderFingerprint(body: z.infer<typeof OrderBody>, phone: string): string {
  const parts = partsOf(body);
  const merged = new Map<string, number>();
  for (const it of body.items) {
    const k = `${it.productId}:${it.colourId}:${it.sizeId}`;
    merged.set(k, (merged.get(k) ?? 0) + it.qty);
  }
  const canon = {
    name: body.name,
    phone,
    email: body.email ?? null,
    areaId: body.areaId,
    address: parts ? composeAddress(parts) : (body.address ?? null),
    note: body.note ?? null,
    code: body.code ? body.code.toUpperCase() : null,
    items: [...merged.entries()].sort(([a], [b]) => (a < b ? -1 : 1)),
  };
  return createHash('sha256').update(JSON.stringify(canon)).digest('hex');
}

async function firstOrderFor(q: Db | Tx, key: string, hash: string) {
  const row = await q.selectFrom('orders').select(['id', 'number', 'idempotency_hash']).where('idempotency_key', '=', key).executeTakeFirst();
  if (!row) return null;
  // orders placed before the hash existed have none: a retry of those is accepted as before
  if (row.idempotency_hash !== null && row.idempotency_hash !== hash) {
    throw conflict('This order is different from the one first placed with this request.', 'idempotency_mismatch', { number: row.number });
  }
  return { created: false as const, order: await orderSummary(q, row.id) };
}

async function orderSummary(q: Db | Tx, orderId: number) {
  const o = await q.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirstOrThrow();
  const items = await q
    .selectFrom('order_items')
    .select(['product_id', 'colour_id', 'size_id', 'title_snapshot as title', 'colour_snapshot as colour', 'size_snapshot as size', 'qty', 'unit_price_cents', 'original_price_cents', 'line_total_cents'])
    .where('order_id', '=', orderId)
    .execute();
  return {
    number: o.number,
    status: o.status,
    trackingToken: o.tracking_token,
    trackingUrl: `${config.PUBLIC_STORE_URL}/order/${o.tracking_token}`,
    items,
    subtotalCents: o.subtotal_cents,
    promoSavingsCents: o.promo_savings_cents,
    orderOfferCents: o.order_offer_cents,
    codeDiscountCents: o.code_discount_cents,
    deliveryFeeCents: o.delivery_fee_cents,
    totalCents: o.total_cents,
    placedAt: o.placed_at,
  };
}

export async function placeOrder(body: z.infer<typeof OrderBody>, idempotencyKey: string, requestId: string | null) {
  if (!/^[0-9a-fA-F-]{36}$/.test(idempotencyKey)) throw badRequest('Send a unique Idempotency-Key header (a UUID) with each order.');
  idempotencyKey = idempotencyKey.toLowerCase();
  if (body.website) throw new AppError(400, 'spam', 'Your order could not be placed.');
  // Under 2 s since checkout opened is a bot, or a shopper with saved details tapping at once:
  // say how long to wait, and the page retries by itself.
  if (body.fillMs !== undefined && body.fillMs < MIN_FILL_MS) {
    throw new AppError(400, 'too_fast', 'One moment, then try again.', { retryAfterMs: MIN_FILL_MS - body.fillMs + 100 });
  }

  const settings = await getSettings();
  const phone = normalizePhone(body.phone, settings.store.defaultCountryCode);
  if (!phone) throw new AppError(400, 'validation_failed', 'Some fields are not valid.', [{ path: 'phone', message: 'Enter a valid mobile number.' }]);
  // checked by the body's refinement: the four parts, or the old single address
  const parts = partsOf(body);
  const address = parts ? composeAddress(parts) : body.address!;
  const partColumns = parts ? addressColumns(parts) : noAddressColumns;

  // Everything the order needs to read, in one round trip and before the transaction, so the
  // transaction (and the stock-row locks it takes) lasts as few statements as possible. These are
  // the same plain reads the transaction made before (fresh, not from the cache); stock is still
  // checked and reserved inside it by the conditional UPDATE.
  const hash = orderFingerprint(body, phone);
  const [existing, blocked, area, items, promoSet, s] = await Promise.all([
    firstOrderFor(db, idempotencyKey, hash),
    db.selectFrom('customers').select('is_blocked').where('phone', '=', phone).executeTakeFirst(),
    db.selectFrom('delivery_areas').select(['id', 'fee_cents']).where('id', '=', body.areaId).where('is_active', '=', 1).executeTakeFirst(),
    resolveItems(db, body.items),
    loadPromotions(db, true),
    getSettings(db, true),
  ]);
  if (existing) return existing;
  if (blocked?.is_blocked) throw new AppError(403, 'blocked', 'We could not take this order online. Please contact us on WhatsApp.');
  if (!allowPhone(phone, idempotencyKey)) throw new AppError(429, 'too_many_orders', 'Too many orders from this number. Please contact us on WhatsApp.');

  let orderId: number;
  let stockVisible = false;
  try {
    orderId = await withTx(async (trx) => {
      const now = new Date();
      if (!area) throw unprocessable('bad_area', 'Choose a delivery area from the list.');
      const { variants, missing } = items;
      if (missing.length) throw conflict('Some items are no longer available.', 'unavailable', missing);
      const { promotions } = promoSet;

      // 1. Customer by phone first (upsert; LAST_INSERT_ID(id) returns the existing id on update).
      // This row is per-phone, not contended, so doing it before the stock reservation keeps
      // the hot stock-row locks held for as few statements as possible.
      const cu = await trx
        .insertInto('customers')
        .values({ phone, name: body.name, email: body.email ?? null, order_count: 1, first_order_at: now, last_order_at: now })
        // a new email replaces the old one; no email keeps what we had
        .onDuplicateKeyUpdate({ name: body.name, email: body.email ?? sql<string | null>`email`, order_count: sql`order_count + 1`, last_order_at: now, id: sql`LAST_INSERT_ID(id)` })
        .executeTakeFirstOrThrow();
      const customerId = Number(cu.insertId);
      const blockedNow = await trx.selectFrom('customers').select('is_blocked').where('id', '=', customerId).executeTakeFirstOrThrow();
      if (blockedNow.is_blocked) throw new AppError(403, 'blocked', 'We could not take this order online. Please contact us on WhatsApp.');
      const addr = await trx.selectFrom('customer_addresses').select('id').where('customer_id', '=', customerId).where('area_id', '=', area.id).where('address', '=', address).executeTakeFirst();
      if (addr) await trx.updateTable('customer_addresses').set({ last_used_at: now, note: body.note ?? null }).where('id', '=', addr.id).execute();
      else await trx.insertInto('customer_addresses').values({ customer_id: customerId, area_id: area.id, address, ...partColumns, note: body.note ?? null }).execute();

      // 2. Reserve stock, one conditional UPDATE per line, in stock-id order (lock order: stock → code → counter)
      const soldOut: Array<{ productId: number; colourId: number | null; sizeId: number; title: string; size: string; colour: string }> = [];
      for (const v of variants) {
        const r = await trx
          .updateTable('stock')
          .set({ reserved: sql`reserved + ${v.qty}` })
          .where('id', '=', v.stockId)
          .where('available', '>=', v.qty)
          .executeTakeFirst();
        if (Number(r.numUpdatedRows) !== 1) soldOut.push({ productId: v.productId, colourId: v.colourId, sizeId: v.sizeId, title: v.title, size: v.size, colour: v.colour });
      }
      if (soldOut.length) throw conflict('Sorry, some sizes just sold out.', 'sold_out', soldOut);
      // current values (rows already locked by this transaction): did a size reach the low-stock threshold or zero?
      const after = await trx.selectFrom('stock').select('available').where('id', 'in', variants.map((v) => v.stockId)).execute();
      stockVisible = after.some((r) => r.available <= s.lowStockThreshold);

      // 3. Price again with fresh data, locking the code row
      const code = body.code ? await loadCode(trx, body.code, phone, true) : null;
      if (body.code && !code) throw unprocessable('code_not_found', 'This code does not exist.');
      const q = quote({
        lines: toLineInputs(variants),
        promotions,
        now: new Date(),
        code,
        phone,
        deliveryFeeCents: area.fee_cents,
        freeDeliveryThresholdCents: s.freeDeliveryThresholdCents,
      });
      if (q.code.status === 'rejected') {
        throw unprocessable('code_rejected', codeRejectionMessage(q.code.reason, q.code.minOrderCents), { reason: q.code.reason });
      }
      if (body.expectedTotalCents !== undefined && body.expectedTotalCents !== q.totalCents) {
        throw conflict('Prices changed since you opened checkout. Please check the new total.', 'price_changed', presentQuote(variants, q));
      }
      if (q.code.status === 'applied') {
        const u = await trx
          .updateTable('promo_codes')
          .set({ used_count: sql`used_count + 1` })
          .where('id', '=', q.code.codeId)
          .where((eb) => eb.or([eb('max_uses', 'is', null), eb('used_count', '<', eb.ref('max_uses'))]))
          .executeTakeFirst();
        if (Number(u.numUpdatedRows) !== 1) throw unprocessable('code_rejected', codeRejectionMessage('used_up'), { reason: 'used_up' });
      }

      // 4. The order, its lines (with snapshots), code use and history. The order number is set
      // last (step 5): every order waits for the one counter row, so it is locked only for the
      // final statements. Until then the row carries a placeholder no one ever sees (it is not
      // committed), unique like the real one.
      const o = await trx
        .insertInto('orders')
        .values({
          number: `~${randomString(15)}`,
          tracking_token: randomString(24),
          idempotency_key: idempotencyKey,
          idempotency_hash: hash,
          customer_id: customerId,
          phone,
          name: body.name,
          area_id: area.id,
          address,
          ...partColumns,
          note: body.note ?? null,
          subtotal_cents: q.subtotalCents,
          promo_savings_cents: q.promoSavingsCents,
          order_offer_id: q.orderOffer?.promotionId ?? null,
          order_offer_cents: q.orderOffer?.discountCents ?? 0,
          code_id: q.code.status === 'applied' ? q.code.codeId : null,
          code_discount_cents: q.code.status === 'applied' ? q.code.discountCents : 0,
          delivery_fee_cents: q.deliveryFeeCents,
          total_cents: q.totalCents,
          placed_at: now,
        })
        .executeTakeFirstOrThrow();
      const oid = Number(o.insertId);
      await trx
        .insertInto('order_items')
        .values(
          q.lines.map((l) => {
            const v = variants.find((x) => String(x.stockId) === l.key)!;
            return {
              order_id: oid,
              product_id: v.productId,
              colour_id: v.colourId,
              size_id: v.sizeId,
              title_snapshot: v.title,
              colour_snapshot: v.colour,
              size_snapshot: v.size,
              qty: l.qty,
              unit_price_cents: l.unitCents,
              original_price_cents: l.originalUnitCents,
              line_total_cents: l.lineTotalCents,
              promotion_id: l.promotionId,
            };
          }),
        )
        .execute();
      if (q.code.status === 'applied') await trx.insertInto('code_redemptions').values({ code_id: q.code.codeId, order_id: oid, phone }).execute();
      await trx.insertInto('order_status_history').values({ order_id: oid, from_status: null, to_status: 'new', actor_type: 'customer' }).execute();

      // 5. Readable, gap-free order number from an atomic counter (the OK packet carries LAST_INSERT_ID)
      const ctr = await sql`UPDATE counters SET value = LAST_INSERT_ID(value + 1) WHERE name = 'order_number'`.execute(trx);
      let n = ctr.insertId !== undefined ? Number(ctr.insertId) : 0;
      if (!n) n = (await sql<{ n: number }>`SELECT LAST_INSERT_ID() AS n`.execute(trx)).rows[0]!.n;
      const number = `ADL-${n}`;
      await trx.updateTable('orders').set({ number }).where('id', '=', oid).execute();
      await logActivity(trx, { type: 'customer', staffId: null, requestId }, 'order', oid, 'placed', undefined, { number, total: q.totalCents });
      return oid;
    });
  } catch (e) {
    // two identical requests at the same moment: the second hits the unique key
    if (isDuplicateKey(e, 'uq_orders_idempotency')) {
      const first = await firstOrderFor(db, idempotencyKey, hash);
      if (first) return first;
    }
    throw e;
  }

  // Only a size at or under the low-stock threshold changes what shoppers see ("only N left",
  // sold-out flags, size pickers);
  // other orders leave the catalogue cache warm. Sale prices are untouched by orders.
  if (stockVisible) cache.invalidate(TAGS.catalog);
  const summary = await orderSummary(db, orderId);
  void notifyNewOrder(summary.number, summary.totalCents);
  return { created: true, order: summary };
}

async function notifyNewOrder(number: string, totalCents: number) {
  const s = await getSettings();
  const to = s.ownerNotifyEmail;
  if (to) await sendMail(to, `New order ${number}`, `A new order ${number} for ${formatMoney(totalCents)} is waiting for confirmation.`);
}
