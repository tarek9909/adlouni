import { addressColumns, composeAddress, noAddressColumns, partsOf } from '../lib/address.ts';
import { codeRejectionMessage, quote } from '@adlouni/pricing';
import { sql } from 'kysely';
import { withTx, type Tx } from '../db/index.ts';
import { logActivity, type Actor } from '../lib/audit.ts';
import { cache, TAGS } from '../lib/cache.ts';
import { conflict, notFound, unprocessable } from '../lib/errors.ts';
import { getSettings } from '../lib/settings.ts';
import { loadCode, loadPromotions } from './promotions-data.ts';
import { disableRewardsFromOrder, issueLoyaltyRewards, type IssuedCode } from './loyalty.ts';

export type OrderStatus = 'new' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled' | 'refused' | 'returned';

/** Allowed moves (TRD section 12) */
export const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  new: ['confirmed', 'cancelled'],
  confirmed: ['shipped', 'cancelled'],
  shipped: ['delivered', 'refused'],
  // A delivered order leaves Delivered only through "Record a return" (recordReturn below).
  delivered: [],
  cancelled: [],
  refused: [],
  returned: [],
};

interface ItemRow {
  id: number;
  product_id: number;
  colour_id: number | null;
  colour_snapshot: string;
  size_id: number;
  qty: number;
}

/** Locks the stock rows of an order's lines in ascending id order and returns them keyed by line. */
async function lockStockFor(trx: Tx, items: ItemRow[]) {
  // NULL with an empty snapshot is an uncoloured variant; NULL with a saved colour
  // name means the colour was deleted and its stock rows have already been removed.
  const live = items.filter((i) => i.colour_id !== null || i.colour_snapshot === '');
  if (!live.length) return new Map<number, number>();
  const rows = await trx
    .selectFrom('stock')
    .select(['id', 'product_id', 'colour_id', 'size_id'])
    .where((eb) => eb.or(live.map((i) => eb.and([eb('product_id', '=', i.product_id), i.colour_id === null ? eb('colour_id', 'is', null) : eb('colour_id', '=', i.colour_id), eb('size_id', '=', i.size_id)]))))
    .orderBy('id')
    .forUpdate()
    .execute();
  const map = new Map<number, number>(); // order_item id -> stock id
  for (const i of live) {
    const s = rows.find((r) => r.product_id === i.product_id && r.colour_id === i.colour_id && r.size_id === i.size_id);
    if (s) map.set(i.id, s.id);
  }
  return map;
}

async function adjustStock(trx: Tx, items: ItemRow[], fn: (qty: number) => { reserved?: number; onHand?: number }) {
  const stockOf = await lockStockFor(trx, items);
  const ordered = [...items].sort((a, b) => (stockOf.get(a.id) ?? 0) - (stockOf.get(b.id) ?? 0));
  for (const i of ordered) {
    const sid = stockOf.get(i.id);
    if (!sid) continue; // colour or size removed since: nothing to put back
    const d = fn(i.qty);
    const set: Record<string, unknown> = {};
    if (d.reserved) set.reserved = sql`reserved + ${d.reserved}`;
    if (d.onHand) set.on_hand = sql`on_hand + ${d.onHand}`;
    await trx.updateTable('stock').set(set).where('id', '=', sid).execute();
  }
}

/** Voids the order's use of its promo code and gives the use back (cancelled and refused orders). */
async function giveCodeBack(trx: Tx, orderId: number, codeId: number, now: Date) {
  const v = await trx.updateTable('code_redemptions').set({ voided_at: now }).where('order_id', '=', orderId).where('voided_at', 'is', null).executeTakeFirst();
  if (Number(v.numUpdatedRows)) await trx.updateTable('promo_codes').set({ used_count: sql`used_count - 1` }).where('id', '=', codeId).where('used_count', '>', 0).execute();
}

export interface TransitionResult {
  status: OrderStatus;
  issuedCodes: IssuedCode[];
  suggestBlock: boolean;
}

export async function changeStatus(
  orderId: number,
  to: OrderStatus,
  actor: Actor,
  opts: { reason?: string; courierName?: string; courierNote?: string; expectedUpdatedAt?: Date } = {},
): Promise<TransitionResult> {
  // D1: moving a delivered order to Returned by status would put every unit back on the shelf, even after
  // a partial return or for damaged items. Returns go through recordReturn, which knows what came back.
  if (to === 'returned') throw unprocessable('use_return', 'Record the return from the order page.');
  const result = await withTx(async (trx) => {
    // the order row lock serialises two staff moving the same order at once
    const o = await trx.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirst();
    if (!o) throw notFound('Order');
    if (opts.expectedUpdatedAt && opts.expectedUpdatedAt.getTime() !== o.updated_at.getTime()) {
      throw conflict('This order was changed by someone else. Reload to see the latest version.', 'stale_record');
    }
    if (!TRANSITIONS[o.status].includes(to)) {
      throw conflict(`An order that is ${o.status} cannot be moved to ${to}.`, 'invalid_transition', { from: o.status, to, allowed: TRANSITIONS[o.status] });
    }
    if ((to === 'cancelled' || to === 'refused') && !opts.reason) throw unprocessable('reason_required', 'Give a reason.');
    const items = await trx.selectFrom('order_items').select(['id', 'product_id', 'colour_id', 'colour_snapshot', 'size_id', 'qty']).where('order_id', '=', orderId).execute();
    const now = new Date();
    const set: Record<string, unknown> = { status: to };
    let issuedCodes: IssuedCode[] = [];
    let suggestBlock = false;

    switch (to) {
      case 'confirmed':
        set.confirmed_at = now;
        break;
      case 'cancelled':
        await adjustStock(trx, items, (q) => ({ reserved: -q }));
        if (o.code_id) await giveCodeBack(trx, orderId, o.code_id, now);
        set.closed_at = now;
        break;
      case 'shipped':
        await adjustStock(trx, items, (q) => ({ reserved: -q, onHand: -q }));
        set.shipped_at = now;
        if (opts.courierName !== undefined) set.courier_name = opts.courierName;
        if (opts.courierNote !== undefined) set.courier_note = opts.courierNote;
        break;
      case 'delivered': {
        set.delivered_at = now;
        // A free exchange order is the same sale as the original: it adds nothing to the customer's
        // counters and earns no loyalty code or milestone.
        if (o.exchange_of_order_id === null) {
          await trx
            .updateTable('customers')
            .set({ delivered_count: sql`delivered_count + 1`, total_spent_cents: sql`total_spent_cents + ${o.total_cents}` })
            .where('id', '=', o.customer_id)
            .execute();
          const c = await trx.selectFrom('customers').select('delivered_count').where('id', '=', o.customer_id).executeTakeFirstOrThrow();
          issuedCodes = await issueLoyaltyRewards(trx, { id: o.id, customer_id: o.customer_id, phone: o.phone }, c.delivered_count);
        }
        break;
      }
      case 'refused': {
        await adjustStock(trx, items, (q) => ({ onHand: q }));
        // D3: a parcel the customer refused gives the promo code back, as a cancel does
        if (o.code_id) await giveCodeBack(trx, orderId, o.code_id, now);
        await trx.updateTable('customers').set({ refused_count: sql`refused_count + 1` }).where('id', '=', o.customer_id).execute();
        const [c, s] = await Promise.all([
          trx.selectFrom('customers').select(['refused_count', 'is_blocked']).where('id', '=', o.customer_id).executeTakeFirstOrThrow(),
          getSettings(trx),
        ]);
        suggestBlock = !c.is_blocked && c.refused_count >= s.refusalLimit;
        set.closed_at = now;
        break;
      }
    }
    set.updated_at = now;
    await trx.updateTable('orders').set(set).where('id', '=', orderId).execute();
    await trx
      .insertInto('order_status_history')
      .values({ order_id: orderId, from_status: o.status, to_status: to, reason: opts.reason ?? null, actor_type: actor.type, actor_staff_id: actor.staffId })
      .execute();
    await logActivity(trx, actor, 'order', orderId, `status_${to}`, { status: o.status }, { status: to, reason: opts.reason, issuedCodes: issuedCodes.map((c) => c.code) });
    return { status: to, issuedCodes, suggestBlock };
  });
  // Only these put units back on sale (available goes up), which can change what shoppers see.
  // Confirming, shipping (on hand and reserved both go down by the same amount) and delivering
  // leave available stock as it was, so the catalogue cache stays warm (test/cache-writes.test.ts).
  if (to === 'cancelled' || to === 'refused') cache.invalidate(TAGS.catalog);
  return result;
}

export interface LineInput {
  productId: number;
  colourId: number | null;
  sizeId: number;
  qty: number;
}

/** Adds up lines for the same product, colour and size (the same piece picked twice). */
export function mergeLines<T extends LineInput>(lines: T[]): T[] {
  const merged = new Map<string, T>();
  for (const it of lines) {
    const k = `${it.productId}:${it.colourId}:${it.sizeId}`;
    const prev = merged.get(k);
    merged.set(k, prev ? { ...prev, qty: prev.qty + it.qty } : { ...it });
  }
  return [...merged.values()];
}

export interface EditInput {
  /** free text; clears the parts (use the parts instead where you have them) */
  address?: string;
  /** all four together, already checked (lib/address.ts) */
  street?: string;
  building?: string;
  floor?: string;
  referencePoint?: string;
  areaId?: number;
  note?: string | null;
  /**
   * The lines to price and reserve at today's prices. Give `orderItemId` for a line that is already
   * on the order. A line that can no longer be priced (its colour or size was deleted) is not sent:
   * it stays as it is, with its price, unless its id is in `remove`.
   */
  items?: Array<LineInput & { orderItemId?: number }>;
  /** ids of order lines to take off the order (the way to drop a line that can't be re-priced) */
  remove?: number[];
  /** work out the result and roll it back: nothing is saved */
  dryRun?: boolean;
}

export interface EditResult {
  dryRun: boolean;
  previousTotalCents: number;
  subtotalCents: number;
  deliveryFeeCents: number;
  codeDiscountCents: number;
  /** what the courier collects after the edit */
  totalCents: number;
  /** the promo code the edit took off the order, and why */
  codeRemoved: { code: string; reason: string; reasonCode: string } | null;
  /** lines that can't be re-priced and were left as they are */
  keptLineIds: number[];
}

class DryRunDone extends Error {
  constructor(public readonly result: EditResult) {
    super('dry run');
  }
}

/**
 * Edits an order before it ships (BRD OR-06): replaces its lines, re-reserves stock and
 * re-prices it at today's prices. The code stays if it still qualifies, otherwise it is
 * removed and its use given back (and the result says so). Lines that can't be re-priced are
 * left alone unless the caller lists them in `remove`. With dryRun the answer is the same but
 * nothing is saved.
 */
export async function editOrder(orderId: number, input: EditInput, actor: Actor, expectedUpdatedAt?: Date): Promise<EditResult> {
  let result: EditResult;
  try {
    result = await withTx((trx) => editOrderIn(trx, orderId, input, actor, expectedUpdatedAt));
  } catch (e) {
    if (e instanceof DryRunDone) return e.result;
    throw e;
  }
  cache.invalidate(TAGS.catalog);
  return result;
}

async function editOrderIn(trx: Tx, orderId: number, input: EditInput, actor: Actor, expectedUpdatedAt?: Date): Promise<EditResult> {
  const o = await trx.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirst();
  if (!o) throw notFound('Order');
  if (expectedUpdatedAt && expectedUpdatedAt.getTime() !== o.updated_at.getTime()) {
    throw conflict('This order was changed by someone else. Reload to see the latest version.', 'stale_record');
  }
  if (o.status !== 'new' && o.status !== 'confirmed') throw conflict('Only orders that have not shipped can be edited.', 'not_editable');
  const areaId = input.areaId ?? o.area_id;
  const area = await trx.selectFrom('delivery_areas').select(['id', 'fee_cents']).where('id', '=', areaId).executeTakeFirst();
  if (!area) throw unprocessable('bad_area', 'Choose a delivery area from the list.');
  const oldItems = await trx
    .selectFrom('order_items')
    .select(['id', 'product_id', 'colour_id', 'colour_snapshot', 'size_id', 'qty', 'unit_price_cents', 'original_price_cents', 'line_total_cents'])
    .where('order_id', '=', orderId)
    .orderBy('id')
    .execute();

  // A line is "live" while its colour and size still have a stock row to reserve from and to price.
  const stockOf = await lockStockFor(trx, oldItems);
  const liveOld = oldItems.filter((i) => stockOf.has(i.id));
  const orphans = oldItems.filter((i) => !stockOf.has(i.id));
  const removeIds = new Set(input.remove ?? []);
  for (const id of removeIds) if (!oldItems.some((i) => i.id === id)) throw unprocessable('bad_line', 'That item is not part of this order.');
  const keptOrphans = orphans.filter((i) => !removeIds.has(i.id));
  for (const it of input.items ?? []) {
    if (it.orderItemId === undefined) continue;
    if (!oldItems.some((i) => i.id === it.orderItemId)) throw unprocessable('bad_line', 'That item is not part of this order.');
    if (orphans.some((i) => i.id === it.orderItemId)) throw unprocessable('orphan_line', 'That item can no longer be changed: leave it as it is, or remove it.');
  }
  // taking lines off without sending items means "everything else stays": the other live lines are re-sent as they are
  let items = input.items;
  if (!items && removeIds.size) {
    items = liveOld.filter((i) => !removeIds.has(i.id)).map((i) => ({ orderItemId: i.id, productId: i.product_id, colourId: i.colour_id, sizeId: i.size_id, qty: i.qty }));
    if (!items.length) throw unprocessable('empty_order', 'An order needs at least one item.');
  }

  let codeRemoved: EditResult['codeRemoved'] = null;
  if (items) {
    // release the old reservation, then reserve the new lines (same conditional update as checkout)
    await adjustStock(trx, oldItems, (q) => ({ reserved: -q }));
    const lines = mergeLines(items);
    const variants = await trx
      .selectFrom('stock as s')
      .innerJoin('products as p', 'p.id', 's.product_id')
      .leftJoin('colours as c', 'c.id', 's.colour_id')
      .innerJoin('sizes as z', 'z.id', 's.size_id')
      .select(['s.id', 's.product_id', 's.colour_id', 's.size_id', 'p.title', 'p.price_cents', 'p.category_id', 'c.name as colour', 'z.label as size'])
      .where((eb) => eb.or(lines.map((l) => eb.and([eb('s.product_id', '=', l.productId), l.colourId === null ? eb('s.colour_id', 'is', null) : eb('s.colour_id', '=', l.colourId), eb('s.size_id', '=', l.sizeId)]))))
      .orderBy('s.id')
      .execute();
    if (variants.length !== lines.length) throw conflict('Some items are not available in that colour and size.', 'unavailable');
    const qtyOf = (v: { product_id: number; colour_id: number | null; size_id: number }) => lines.find((l) => l.productId === v.product_id && l.colourId === v.colour_id && l.sizeId === v.size_id)!.qty;
    const short: unknown[] = [];
    for (const v of variants) {
      const qty = qtyOf(v);
      const r = await trx.updateTable('stock').set({ reserved: sql`reserved + ${qty}` }).where('id', '=', v.id).where('available', '>=', qty).executeTakeFirst();
      if (Number(r.numUpdatedRows) !== 1) short.push({ productId: v.product_id, colourId: v.colour_id, sizeId: v.size_id, title: v.title, size: v.size });
    }
    if (short.length) throw conflict('Not enough stock for some items.', 'sold_out', short);

    // re-price
    const { promotions } = await loadPromotions(trx);
    const codeText = o.code_id ? (await trx.selectFrom('promo_codes').select('code').where('id', '=', o.code_id).executeTakeFirstOrThrow()).code : null;
    let code = codeText ? await loadCode(trx, codeText, o.phone, true) : null;
    if (code) code = { ...code, usedCount: Math.max(0, code.usedCount - 1), usesByThisPhone: Math.max(0, code.usesByThisPhone - 1) }; // this order's own use
    const s = await getSettings(trx);
    const q = quote({
      lines: variants.map((v) => ({ key: String(v.id), productId: v.product_id, categoryId: v.category_id, qty: qtyOf(v), unitPriceCents: v.price_cents })),
      promotions,
      now: new Date(),
      code,
      phone: o.phone,
      deliveryFeeCents: area.fee_cents,
      freeDeliveryThresholdCents: s.freeDeliveryThresholdCents,
    });
    let codeId = o.code_id;
    if (o.code_id && q.code.status !== 'applied') {
      const reasonCode = q.code.status === 'rejected' ? q.code.reason : 'unavailable';
      codeRemoved = { code: codeText!, reasonCode, reason: q.code.status === 'rejected' ? codeRejectionMessage(q.code.reason, q.code.minOrderCents) : 'This code can no longer be used.' };
      await trx.updateTable('code_redemptions').set({ voided_at: new Date() }).where('order_id', '=', orderId).where('voided_at', 'is', null).execute();
      await trx.updateTable('promo_codes').set({ used_count: sql`used_count - 1` }).where('id', '=', o.code_id).where('used_count', '>', 0).execute();
      codeId = null;
    }
    // only the lines that were re-priced are replaced; a line that can't be priced keeps its row and its price
    const replaced = [...new Set([...liveOld.map((i) => i.id), ...removeIds])];
    if (replaced.length) await trx.deleteFrom('order_items').where('order_id', '=', orderId).where('id', 'in', replaced).execute();
    await trx
      .insertInto('order_items')
      .values(
        q.lines.map((l) => {
          const v = variants.find((x) => String(x.id) === l.key)!;
          return {
            order_id: orderId,
            product_id: v.product_id,
            colour_id: v.colour_id,
            size_id: v.size_id,
            title_snapshot: v.title,
            colour_snapshot: v.colour ?? '',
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
    const keptCents = keptOrphans.reduce((a, i) => a + i.line_total_cents, 0);
    const keptSavings = keptOrphans.reduce((a, i) => a + Math.max(0, i.original_price_cents - i.unit_price_cents) * i.qty, 0);
    await trx
      .updateTable('orders')
      .set({
        subtotal_cents: q.subtotalCents + keptCents,
        promo_savings_cents: q.promoSavingsCents + keptSavings,
        order_offer_id: q.orderOffer?.promotionId ?? null,
        order_offer_cents: q.orderOffer?.discountCents ?? 0,
        code_id: codeId,
        code_discount_cents: codeId && q.code.status === 'applied' ? q.code.discountCents : 0,
        delivery_fee_cents: q.deliveryFeeCents,
        total_cents: q.totalCents + keptCents,
      })
      .where('id', '=', orderId)
      .execute();
    await logActivity(trx, actor, 'order', orderId, 'edit_items', { total: o.total_cents }, { total: q.totalCents + keptCents, lines, removed: [...removeIds], codeRemoved: codeRemoved?.reason });
  } else if (input.areaId !== undefined && input.areaId !== o.area_id) {
    // area change only: delivery fee follows the area
    const s = await getSettings(trx);
    const goods = o.subtotal_cents - o.order_offer_cents - o.code_discount_cents;
    const freeByCode = o.code_id ? (await trx.selectFrom('promo_codes').select('kind').where('id', '=', o.code_id).executeTakeFirst())?.kind === 'free_delivery' : false;
    const fee = freeByCode || (s.freeDeliveryThresholdCents !== null && goods >= s.freeDeliveryThresholdCents) ? 0 : area.fee_cents;
    await trx.updateTable('orders').set({ delivery_fee_cents: fee, total_cents: goods + fee }).where('id', '=', orderId).execute();
  }
  const set: Record<string, unknown> = { updated_at: new Date() };
  const parts = partsOf(input);
  const address = parts ? composeAddress(parts) : input.address;
  if (address !== undefined) Object.assign(set, { address }, parts ? addressColumns(parts) : noAddressColumns);
  if (input.areaId !== undefined) set.area_id = input.areaId;
  if (input.note !== undefined) set.note = input.note;
  await trx.updateTable('orders').set(set).where('id', '=', orderId).execute();
  if (address !== undefined || input.areaId !== undefined || input.note !== undefined) {
    await logActivity(trx, actor, 'order', orderId, 'edit_details', { address: o.address, area_id: o.area_id, note: o.note }, { address, area_id: input.areaId, note: input.note });
  }
  const after = await trx.selectFrom('orders').select(['subtotal_cents', 'delivery_fee_cents', 'code_discount_cents', 'total_cents']).where('id', '=', orderId).executeTakeFirstOrThrow();
  const result: EditResult = {
    dryRun: input.dryRun === true,
    previousTotalCents: o.total_cents,
    subtotalCents: after.subtotal_cents,
    deliveryFeeCents: after.delivery_fee_cents,
    codeDiscountCents: after.code_discount_cents,
    totalCents: after.total_cents,
    codeRemoved,
    keptLineIds: keptOrphans.map((i) => i.id),
  };
  if (input.dryRun) throw new DryRunDone(result); // rolls everything above back
  return result;
}

export interface ReturnInput {
  kind: 'return' | 'exchange';
  reason?: string;
  items: Array<{ orderItemId: number; qty: number; restock: boolean }>;
  replacement?: Array<LineInput>;
}

/**
 * Returns and exchanges after delivery (BRD OR-10). Resellable items go back on hand; damaged
 * ones (restock false) do not. A return records what was refunded: the paid price of each unit
 * (after item promotions, and its share of the order offer and promo code), plus the delivery fee
 * when the return closes the whole order. The refund lowers the customer's total spent and the
 * reports subtract it on the day of the return. A full return (every unit of every line has come
 * back by a return; an exchanged line counts as kept) moves the order to Returned. An exchange
 * creates a linked order at no charge that reserves the replacement sizes and refunds nothing.
 */
export async function recordReturn(orderId: number, input: ReturnInput, actor: Actor) {
  const res = await withTx(async (trx) => {
    const o = await trx.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirst();
    if (!o) throw notFound('Order');
    if (o.status !== 'delivered') throw conflict('Only delivered orders can be returned or exchanged.', 'not_delivered');
    const items = await trx
      .selectFrom('order_items')
      .select(['id', 'product_id', 'colour_id', 'colour_snapshot', 'size_id', 'qty', 'line_total_cents'])
      .where('order_id', '=', orderId)
      .execute();
    // The same line listed twice is added up before it is checked against what is left, so one
    // request can never put the same unit back twice.
    const asked = new Map<number, { orderItemId: number; qty: number; restock: boolean }>();
    for (const it of input.items) {
      const prev = asked.get(it.orderItemId);
      if (!prev) asked.set(it.orderItemId, { ...it });
      else if (prev.restock !== it.restock) throw unprocessable('duplicate_line', 'The same item is listed twice with different "back in stock" choices.');
      else prev.qty += it.qty;
    }
    const lines = [...asked.values()];
    const prior = await trx
      .selectFrom('return_items as ri')
      .innerJoin('returns as r', 'r.id', 'ri.return_id')
      .select(['ri.order_item_id', 'r.kind', (eb) => eb.fn.sum<number>('ri.qty').as('qty')])
      .where('r.order_id', '=', orderId)
      .groupBy(['ri.order_item_id', 'r.kind'])
      .execute();
    const priorQty = (lineId: number, kind?: 'return' | 'exchange') => prior.filter((a) => a.order_item_id === lineId && (!kind || a.kind === kind)).reduce((n, a) => n + Number(a.qty), 0);
    for (const it of lines) {
      const line = items.find((i) => i.id === it.orderItemId);
      if (!line) throw unprocessable('bad_line', 'That item is not part of this order.');
      if (it.qty + priorQty(line.id) > line.qty) throw unprocessable('too_many', 'You cannot return more than was ordered.');
    }
    let replacementOrderId: number | null = null;
    if (input.kind === 'exchange') {
      if (!input.replacement?.length) throw unprocessable('replacement_required', 'Choose the replacement items.');
      replacementOrderId = await createExchangeOrder(trx, o, mergeLines(input.replacement));
    }

    // what the customer gets back
    const goods = o.subtotal_cents - o.order_offer_cents - o.code_discount_cents;
    const share = o.subtotal_cents > 0 ? goods / o.subtotal_cents : 0;
    // cumulative rounding per line, so returning a line in pieces refunds exactly what returning it at once would
    const partOf = (line: (typeof items)[number], qty: number, scale: number) => {
      if (input.kind !== 'return' || line.qty < 1) return 0;
      const paid = line.line_total_cents * scale;
      const before = priorQty(line.id, 'return');
      return Math.max(0, Math.round((paid * (before + qty)) / line.qty) - Math.round((paid * before) / line.qty));
    };
    const itemRefunds = lines.map((i) => {
      const line = items.find((x) => x.id === i.orderItemId)!;
      return { ...i, refund: partOf(line, i.qty, share), lineCents: partOf(line, i.qty, 1) };
    });
    const thisReturn = new Map(lines.map((i) => [i.orderItemId, i.qty]));
    const full = input.kind === 'return' && items.every((i) => priorQty(i.id, 'return') + (thisReturn.get(i.id) ?? 0) >= i.qty);
    let refundCents = itemRefunds.reduce((a, i) => a + i.refund, 0);
    if (full) {
      // the closing return also gives back the delivery fee and any rounding, so a fully returned order refunds what was paid
      const paidBack = await trx.selectFrom('returns').select((eb) => eb.fn.coalesce(eb.fn.sum<number>('refund_cents'), eb.lit(0)).as('n')).where('order_id', '=', orderId).executeTakeFirstOrThrow();
      refundCents += Math.max(0, o.total_cents - Number(paidBack.n) - refundCents);
    }

    const r = await trx
      .insertInto('returns')
      .values({ order_id: orderId, kind: input.kind, reason: input.reason ?? null, refund_cents: refundCents, replacement_order_id: replacementOrderId, created_by_staff_id: actor.staffId })
      .executeTakeFirstOrThrow();
    const returnId = Number(r.insertId);
    await trx.insertInto('return_items').values(itemRefunds.map((i) => ({ return_id: returnId, order_item_id: i.orderItemId, qty: i.qty, restocked: i.restock ? 1 : 0, refund_cents: i.refund, line_cents: i.lineCents }))).execute();
    const restock = lines.filter((i) => i.restock).map((i) => ({ ...items.find((x) => x.id === i.orderItemId)!, qty: i.qty }));
    await adjustStock(trx, restock, (q) => ({ onHand: q }));
    // a free exchange order never counted toward the customer's figures, so nothing comes off them
    if (o.exchange_of_order_id === null) {
      const set: Record<string, unknown> = {};
      if (refundCents) set.total_spent_cents = sql`GREATEST(total_spent_cents, ${refundCents}) - ${refundCents}`;
      if (full) set.delivered_count = sql`GREATEST(delivered_count, 1) - 1`;
      if (Object.keys(set).length) await trx.updateTable('customers').set(set).where('id', '=', o.customer_id).execute();
    }
    if (full) {
      await disableRewardsFromOrder(trx, orderId);
      await trx.updateTable('orders').set({ status: 'returned', closed_at: new Date(), updated_at: new Date() }).where('id', '=', orderId).execute();
      await trx.insertInto('order_status_history').values({ order_id: orderId, from_status: 'delivered', to_status: 'returned', reason: input.reason ?? null, actor_type: actor.type, actor_staff_id: actor.staffId }).execute();
    } else {
      await trx.updateTable('orders').set({ updated_at: new Date() }).where('id', '=', orderId).execute();
    }
    await logActivity(trx, actor, 'order', orderId, input.kind, undefined, { returnId, items: lines, replacementOrderId, full, refundCents });
    return { returnId, replacementOrderId, orderStatus: full ? 'returned' : o.status, refundCents };
  });
  cache.invalidate(TAGS.catalog);
  return res;
}

async function createExchangeOrder(trx: Tx, o: { id: number; number: string; customer_id: number; phone: string; name: string; area_id: number; address: string }, lines: LineInput[]) {
  const variants = await trx
    .selectFrom('stock as s')
    .innerJoin('products as p', 'p.id', 's.product_id')
    .leftJoin('colours as c', 'c.id', 's.colour_id')
    .innerJoin('sizes as z', 'z.id', 's.size_id')
    .select(['s.id', 's.product_id', 's.colour_id', 's.size_id', 'p.title', 'p.price_cents', 'c.name as colour', 'z.label as size'])
    .where((eb) => eb.or(lines.map((l) => eb.and([eb('s.product_id', '=', l.productId), l.colourId === null ? eb('s.colour_id', 'is', null) : eb('s.colour_id', '=', l.colourId), eb('s.size_id', '=', l.sizeId)]))))
    .orderBy('s.id')
    .execute();
  if (variants.length !== lines.length) throw conflict('Some replacement items are not available.', 'unavailable');
  for (const v of variants) {
    const qty = lines.find((l) => l.productId === v.product_id && l.colourId === v.colour_id && l.sizeId === v.size_id)!.qty;
    const r = await trx.updateTable('stock').set({ reserved: sql`reserved + ${qty}` }).where('id', '=', v.id).where('available', '>=', qty).executeTakeFirst();
    if (Number(r.numUpdatedRows) !== 1) throw conflict(`${v.title} in ${v.colour ?? 'No colour'}, ${v.size} is sold out.`, 'sold_out');
  }
  await sql`UPDATE counters SET value = LAST_INSERT_ID(value + 1) WHERE name = 'order_number'`.execute(trx);
  const seq = await sql<{ n: number }>`SELECT LAST_INSERT_ID() AS n`.execute(trx);
  const { randomString } = await import('../lib/util.ts');
  const { randomUUID } = await import('node:crypto');
  const ins = await trx
    .insertInto('orders')
    .values({
      number: `ADL-${seq.rows[0]!.n}`,
      tracking_token: randomString(24),
      idempotency_key: randomUUID(),
      customer_id: o.customer_id,
      phone: o.phone,
      name: o.name,
      area_id: o.area_id,
      address: o.address,
      note: `Exchange for ${o.number}`,
      subtotal_cents: 0,
      delivery_fee_cents: 0,
      total_cents: 0,
      status: 'confirmed',
      confirmed_at: new Date(),
      exchange_of_order_id: o.id,
    })
    .executeTakeFirstOrThrow();
  const nid = Number(ins.insertId);
  await trx
    .insertInto('order_items')
    .values(
      variants.map((v) => {
        const qty = lines.find((l) => l.productId === v.product_id && l.colourId === v.colour_id && l.sizeId === v.size_id)!.qty;
        return {
          order_id: nid,
          product_id: v.product_id,
          colour_id: v.colour_id,
          size_id: v.size_id,
          title_snapshot: v.title,
          colour_snapshot: v.colour ?? '',
          size_snapshot: v.size,
          qty,
          unit_price_cents: 0,
          original_price_cents: v.price_cents,
          line_total_cents: 0,
        };
      }),
    )
    .execute();
  await trx.insertInto('order_status_history').values({ order_id: nid, from_status: null, to_status: 'confirmed', reason: `Exchange for ${o.number}`, actor_type: 'system' }).execute();
  return nid;
}
