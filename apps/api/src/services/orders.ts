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
  delivered: ['returned'],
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
        if (o.code_id) {
          const v = await trx.updateTable('code_redemptions').set({ voided_at: now }).where('order_id', '=', orderId).where('voided_at', 'is', null).executeTakeFirst();
          if (Number(v.numUpdatedRows)) await trx.updateTable('promo_codes').set({ used_count: sql`used_count - 1` }).where('id', '=', o.code_id).where('used_count', '>', 0).execute();
        }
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
        await trx
          .updateTable('customers')
          .set({ delivered_count: sql`delivered_count + 1`, total_spent_cents: sql`total_spent_cents + ${o.total_cents}` })
          .where('id', '=', o.customer_id)
          .execute();
        const c = await trx.selectFrom('customers').select('delivered_count').where('id', '=', o.customer_id).executeTakeFirstOrThrow();
        issuedCodes = await issueLoyaltyRewards(trx, { id: o.id, customer_id: o.customer_id, phone: o.phone }, c.delivered_count);
        break;
      }
      case 'refused': {
        await adjustStock(trx, items, (q) => ({ onHand: q }));
        await trx.updateTable('customers').set({ refused_count: sql`refused_count + 1` }).where('id', '=', o.customer_id).execute();
        const [c, s] = await Promise.all([
          trx.selectFrom('customers').select(['refused_count', 'is_blocked']).where('id', '=', o.customer_id).executeTakeFirstOrThrow(),
          getSettings(trx),
        ]);
        suggestBlock = !c.is_blocked && c.refused_count >= s.refusalLimit;
        set.closed_at = now;
        break;
      }
      case 'returned':
        await adjustStock(trx, items, (q) => ({ onHand: q }));
        await disableRewardsFromOrder(trx, orderId);
        await trx
          .updateTable('customers')
          .set({ delivered_count: sql`GREATEST(delivered_count, 1) - 1`, total_spent_cents: sql`GREATEST(total_spent_cents, ${o.total_cents}) - ${o.total_cents}` })
          .where('id', '=', o.customer_id)
          .execute();
        set.closed_at = now;
        break;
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
  if (to === 'cancelled' || to === 'refused' || to === 'returned') cache.invalidate(TAGS.catalog);
  return result;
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
  items?: Array<{ productId: number; colourId: number | null; sizeId: number; qty: number }>;
}

/**
 * Edits an order before it ships (BRD OR-06): replaces its lines, re-reserves stock and
 * re-prices it at today's prices. The code stays if it still qualifies, otherwise it is
 * removed and its use given back.
 */
export async function editOrder(orderId: number, input: EditInput, actor: Actor, expectedUpdatedAt?: Date) {
  await withTx(async (trx) => {
    const o = await trx.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirst();
    if (!o) throw notFound('Order');
    if (expectedUpdatedAt && expectedUpdatedAt.getTime() !== o.updated_at.getTime()) {
      throw conflict('This order was changed by someone else. Reload to see the latest version.', 'stale_record');
    }
    if (o.status !== 'new' && o.status !== 'confirmed') throw conflict('Only orders that have not shipped can be edited.', 'not_editable');
    const areaId = input.areaId ?? o.area_id;
    const area = await trx.selectFrom('delivery_areas').select(['id', 'fee_cents']).where('id', '=', areaId).executeTakeFirst();
    if (!area) throw unprocessable('bad_area', 'Choose a delivery area from the list.');
    const oldItems = await trx.selectFrom('order_items').select(['id', 'product_id', 'colour_id', 'colour_snapshot', 'size_id', 'qty', 'unit_price_cents']).where('order_id', '=', orderId).execute();

    let lines = oldItems.filter((i) => i.colour_id !== null || i.colour_snapshot === '').map((i) => ({ productId: i.product_id, colourId: i.colour_id, sizeId: i.size_id, qty: i.qty }));
    if (input.items) {
      // release the old reservation, then reserve the new lines (same conditional update as checkout)
      await adjustStock(trx, oldItems, (q) => ({ reserved: -q }));
      const merged = new Map<string, (typeof lines)[number]>();
      for (const it of input.items) {
        const k = `${it.productId}:${it.colourId}:${it.sizeId}`;
        const prev = merged.get(k);
        merged.set(k, prev ? { ...prev, qty: prev.qty + it.qty } : { ...it });
      }
      lines = [...merged.values()];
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
      const short: unknown[] = [];
      for (const v of variants) {
        const qty = lines.find((l) => l.productId === v.product_id && l.colourId === v.colour_id && l.sizeId === v.size_id)!.qty;
        const r = await trx.updateTable('stock').set({ reserved: sql`reserved + ${qty}` }).where('id', '=', v.id).where('available', '>=', qty).executeTakeFirst();
        if (Number(r.numUpdatedRows) !== 1) short.push({ productId: v.product_id, colourId: v.colour_id, sizeId: v.size_id, title: v.title, size: v.size });
      }
      if (short.length) throw conflict('Not enough stock for some items.', 'sold_out', short);

      // re-price
      const { promotions } = await loadPromotions(trx);
      let code = o.code_id ? await loadCode(trx, (await trx.selectFrom('promo_codes').select('code').where('id', '=', o.code_id).executeTakeFirstOrThrow()).code, o.phone, true) : null;
      if (code) code = { ...code, usedCount: Math.max(0, code.usedCount - 1), usesByThisPhone: Math.max(0, code.usesByThisPhone - 1) }; // this order's own use
      const s = await getSettings(trx);
      const q = quote({
        lines: variants.map((v) => ({ key: String(v.id), productId: v.product_id, categoryId: v.category_id, qty: lines.find((l) => l.productId === v.product_id && l.colourId === v.colour_id && l.sizeId === v.size_id)!.qty, unitPriceCents: v.price_cents })),
        promotions,
        now: new Date(),
        code,
        phone: o.phone,
        deliveryFeeCents: area.fee_cents,
        freeDeliveryThresholdCents: s.freeDeliveryThresholdCents,
      });
      let codeId = o.code_id;
      let codeNote: string | undefined;
      if (o.code_id && q.code.status !== 'applied') {
        codeNote = q.code.status === 'rejected' ? codeRejectionMessage(q.code.reason, q.code.minOrderCents) : undefined;
        await trx.updateTable('code_redemptions').set({ voided_at: new Date() }).where('order_id', '=', orderId).where('voided_at', 'is', null).execute();
        await trx.updateTable('promo_codes').set({ used_count: sql`used_count - 1` }).where('id', '=', o.code_id).where('used_count', '>', 0).execute();
        codeId = null;
      }
      await trx.deleteFrom('order_items').where('order_id', '=', orderId).execute();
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
      await trx
        .updateTable('orders')
        .set({
          subtotal_cents: q.subtotalCents,
          promo_savings_cents: q.promoSavingsCents,
          order_offer_id: q.orderOffer?.promotionId ?? null,
          order_offer_cents: q.orderOffer?.discountCents ?? 0,
          code_id: codeId,
          code_discount_cents: codeId && q.code.status === 'applied' ? q.code.discountCents : 0,
          delivery_fee_cents: q.deliveryFeeCents,
          total_cents: q.totalCents,
        })
        .where('id', '=', orderId)
        .execute();
      await logActivity(trx, actor, 'order', orderId, 'edit_items', { total: o.total_cents }, { total: q.totalCents, lines, codeRemoved: codeNote });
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
  });
  cache.invalidate(TAGS.catalog);
}

export interface ReturnInput {
  kind: 'return' | 'exchange';
  reason?: string;
  items: Array<{ orderItemId: number; qty: number; restock: boolean }>;
  replacement?: Array<{ productId: number; colourId: number | null; sizeId: number; qty: number }>;
}

/**
 * Returns and exchanges after delivery (BRD OR-10). Resellable items go back on hand.
 * A full return moves the order to Returned. An exchange creates a linked order at no
 * charge that reserves the replacement sizes.
 */
export async function recordReturn(orderId: number, input: ReturnInput, actor: Actor) {
  const res = await withTx(async (trx) => {
    const o = await trx.selectFrom('orders').selectAll().where('id', '=', orderId).forUpdate().executeTakeFirst();
    if (!o) throw notFound('Order');
    if (o.status !== 'delivered') throw conflict('Only delivered orders can be returned or exchanged.', 'not_delivered');
    const items = await trx.selectFrom('order_items').select(['id', 'product_id', 'colour_id', 'colour_snapshot', 'size_id', 'qty']).where('order_id', '=', orderId).execute();
    const already = await trx
      .selectFrom('return_items as ri')
      .innerJoin('returns as r', 'r.id', 'ri.return_id')
      .select(['ri.order_item_id', (eb) => eb.fn.sum<number>('ri.qty').as('qty')])
      .where('r.order_id', '=', orderId)
      .groupBy('ri.order_item_id')
      .execute();
    for (const it of input.items) {
      const line = items.find((i) => i.id === it.orderItemId);
      if (!line) throw unprocessable('bad_line', 'That item is not part of this order.');
      const prev = Number(already.find((a) => a.order_item_id === it.orderItemId)?.qty ?? 0);
      if (it.qty + prev > line.qty) throw unprocessable('too_many', 'You cannot return more than was ordered.');
    }
    let replacementOrderId: number | null = null;
    if (input.kind === 'exchange') {
      if (!input.replacement?.length) throw unprocessable('replacement_required', 'Choose the replacement items.');
      replacementOrderId = await createExchangeOrder(trx, o, input.replacement);
    }
    const r = await trx
      .insertInto('returns')
      .values({ order_id: orderId, kind: input.kind, reason: input.reason ?? null, replacement_order_id: replacementOrderId, created_by_staff_id: actor.staffId })
      .executeTakeFirstOrThrow();
    const returnId = Number(r.insertId);
    await trx.insertInto('return_items').values(input.items.map((i) => ({ return_id: returnId, order_item_id: i.orderItemId, qty: i.qty, restocked: i.restock ? 1 : 0 }))).execute();
    const restock = input.items.filter((i) => i.restock).map((i) => ({ ...items.find((x) => x.id === i.orderItemId)!, qty: i.qty }));
    await adjustStock(trx, restock, (q) => ({ onHand: q }));
    // full return: every unit of every line is back
    const totalReturned = new Map<number, number>(already.map((a) => [a.order_item_id, Number(a.qty)]));
    for (const i of input.items) totalReturned.set(i.orderItemId, (totalReturned.get(i.orderItemId) ?? 0) + i.qty);
    const full = input.kind === 'return' && items.every((i) => (totalReturned.get(i.id) ?? 0) >= i.qty);
    if (full) {
      await disableRewardsFromOrder(trx, orderId);
      await trx
        .updateTable('customers')
        .set({ delivered_count: sql`GREATEST(delivered_count, 1) - 1`, total_spent_cents: sql`GREATEST(total_spent_cents, ${o.total_cents}) - ${o.total_cents}` })
        .where('id', '=', o.customer_id)
        .execute();
      await trx.updateTable('orders').set({ status: 'returned', closed_at: new Date(), updated_at: new Date() }).where('id', '=', orderId).execute();
      await trx.insertInto('order_status_history').values({ order_id: orderId, from_status: 'delivered', to_status: 'returned', reason: input.reason ?? null, actor_type: actor.type, actor_staff_id: actor.staffId }).execute();
    }
    await logActivity(trx, actor, 'order', orderId, input.kind, undefined, { returnId, items: input.items, replacementOrderId, full });
    return { returnId, replacementOrderId, orderStatus: full ? 'returned' : o.status };
  });
  cache.invalidate(TAGS.catalog);
  return res;
}

async function createExchangeOrder(trx: Tx, o: { id: number; number: string; customer_id: number; phone: string; name: string; area_id: number; address: string }, lines: NonNullable<ReturnInput['replacement']>) {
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
