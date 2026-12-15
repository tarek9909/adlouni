import { Router, type Response } from 'express';
import { sql } from 'kysely';
import { z } from 'zod';
import { dbRo } from '../db/index.ts';
import { parse, unprocessable } from '../lib/errors.ts';
import { getSettings } from '../lib/settings.ts';
import { addDays, localDay, localDayStart } from '../lib/time.ts';
import { requirePermission } from '../middleware/core.ts';
import { COUNTED_STATUSES } from '../lib/order-status.ts';
import { defaultRange, groupBy, itemRows, rangeCustomers, salesByDay, sumTotals, type Range } from '../services/reports.ts';

const RangeQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), // inclusive in the query, like the date picker
  format: z.enum(['json', 'csv']).default('json'),
});

async function rangeFrom(q: unknown): Promise<Range & { tz: string; format: 'json' | 'csv' }> {
  const f = parse(RangeQuery, q);
  const d = await defaultRange(7);
  const from = f.from ?? d.from;
  const to = f.to ? addDays(f.to, 1) : d.to;
  if (to <= from) throw unprocessable('bad_range', 'The end date must be on or after the start date.');
  if (addDays(from, 366) < to) throw unprocessable('bad_range', 'Choose a range of one year or less.');
  return { from, to, tz: d.tz, format: f.format };
}

function csv(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]!);
  const esc = (v: unknown) => {
    const s = v instanceof Date ? v.toISOString() : String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
}

function send(res: Response, format: 'json' | 'csv', name: string, rows: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
    res.send(csv(rows));
    return;
  }
  res.json({ ...extra, rows });
}

export const reportsRouter = Router();
reportsRouter.use(requirePermission('reports', 'view'));

/** Overview page (frontend 10.2) */
reportsRouter.get('/overview', async (req, res) => {
  const r = await rangeFrom(req.query);
  const s = await getSettings();
  const [days, items, waiting, lowStock, rewards, customers] = await Promise.all([
    salesByDay(r, r.tz),
    itemRows(r, r.tz),
    dbRo.selectFrom('orders').select((eb) => eb.fn.countAll<number>().as('n')).where('status', '=', 'new').executeTakeFirstOrThrow(),
    dbRo
      .selectFrom('stock as s')
      .innerJoin('products as p', 'p.id', 's.product_id')
      .leftJoin('colours as c', 'c.id', 's.colour_id')
      .innerJoin('sizes as z', 'z.id', 's.size_id')
      .select(['p.id as product_id', 'p.title', sql<string>`COALESCE(c.name, 'No colour')`.as('colour'), 'z.label as size', 's.available'])
      .where('s.available', '<=', s.lowStockThreshold)
      .where('p.status', '=', 'published')
      .orderBy('s.available')
      .limit(10)
      .execute(),
    dbRo
      .selectFrom('promo_codes')
      .select([sql<number>`COUNT(*)`.as('issued'), sql<number>`SUM(used_count > 0)`.as('used')])
      .where('source', 'in', ['loyalty', 'campaign'])
      .where('created_at', '>=', localDayStart(r.from, r.tz))
      .where('created_at', '<', localDayStart(r.to, r.tz))
      .executeTakeFirstOrThrow(),
    rangeCustomers(r, r.tz),
  ]);
  const totals = sumTotals(days);
  const titles = new Map((await dbRo.selectFrom('products').select(['id', 'title']).where('id', 'in', items.length ? [...new Set(items.map((i) => i.product_id))] : [0]).execute()).map((p) => [p.id, p.title]));
  res.json({
    range: { from: r.from, to: addDays(r.to, -1) },
    salesCents: totals.net,
    refundsCents: totals.refunds,
    customers,
    orders: totals.orders,
    averageOrderCents: totals.averageOrderCents,
    waitingConfirmation: Number(waiting.n),
    salesByDay: days.map((d) => ({ day: d.day, salesCents: d.net_cents, orders: d.orders_placed })),
    topProducts: groupBy(items, (i) => i.product_id, (i) => ({ productId: i.product_id, title: titles.get(i.product_id) ?? '' })).slice(0, 5),
    lowStock,
    loyalty: { issued: Number(rewards.issued ?? 0), used: Number(rewards.used ?? 0) },
  });
});

reportsRouter.get('/:name', async (req, res) => {
  const name = parse(z.enum(['sales', 'by-category', 'by-product', 'sizes-colours', 'promotions', 'codes', 'refusals', 'returning-customers', 'loyalty']), req.params.name);
  const r = await rangeFrom(req.query);
  const start = localDayStart(r.from, r.tz);
  const end = localDayStart(r.to, r.tz);
  switch (name) {
    case 'sales': {
      const days = await salesByDay(r, r.tz);
      return send(res, r.format, name, days as unknown as Array<Record<string, unknown>>, { totals: sumTotals(days), customers: await rangeCustomers(r, r.tz) });
    }
    case 'by-category': {
      const items = await itemRows(r, r.tz);
      const cats = new Map((await dbRo.selectFrom('categories').select(['id', 'name']).execute()).map((c) => [c.id, c.name]));
      return send(res, r.format, name, groupBy(items, (i) => i.category_id, (i) => ({ category: cats.get(i.category_id) ?? '' })));
    }
    case 'by-product': {
      const items = await itemRows(r, r.tz);
      const ids = [...new Set(items.map((i) => i.product_id))];
      const titles = new Map((ids.length ? await dbRo.selectFrom('products').select(['id', 'title']).where('id', 'in', ids).execute() : []).map((p) => [p.id, p.title]));
      return send(res, r.format, name, groupBy(items, (i) => i.product_id, (i) => ({ productId: i.product_id, title: titles.get(i.product_id) ?? '' })));
    }
    case 'sizes-colours': {
      const items = await itemRows(r, r.tz);
      return send(res, r.format, name, groupBy(items, (i) => `${i.size_label}|${i.colour_name}`, (i) => ({ size: i.size_label, colour: i.colour_name })));
    }
    case 'promotions': {
      // item promotions: the discounted lines
      const items = await dbRo
        .selectFrom('order_items as i')
        .innerJoin('orders as o', 'o.id', 'i.order_id')
        .innerJoin('promotions as p', 'p.id', 'i.promotion_id')
        .select(['p.id', 'p.name', sql<number>`COUNT(DISTINCT o.id)`.as('orders'), sql<number>`SUM(i.qty)`.as('units'), sql<number>`SUM(i.line_total_cents)`.as('sales_cents'), sql<number>`SUM((i.original_price_cents - i.unit_price_cents) * i.qty)`.as('discount_cents')])
        .where('o.placed_at', '>=', start)
        .where('o.placed_at', '<', end)
        .where('o.status', 'in', [...COUNTED_STATUSES])
        .groupBy(['p.id', 'p.name'])
        .execute();
      // order offers (spend X, save Y): the goods of each order the offer applied to, after the offer
      const offers = await dbRo
        .selectFrom('orders as o')
        .innerJoin('promotions as p', 'p.id', 'o.order_offer_id')
        .select([
          'p.id',
          'p.name',
          sql<number>`COUNT(*)`.as('orders'),
          sql<number>`SUM((SELECT SUM(i.qty) FROM order_items i WHERE i.order_id = o.id))`.as('units'),
          sql<number>`SUM(o.subtotal_cents - o.order_offer_cents)`.as('sales_cents'),
          sql<number>`SUM(o.order_offer_cents)`.as('discount_cents'),
        ])
        .where('o.placed_at', '>=', start)
        .where('o.placed_at', '<', end)
        .where('o.status', 'in', [...COUNTED_STATUSES])
        .groupBy(['p.id', 'p.name'])
        .execute();
      // what came back in the range (by the day of the return) comes off the sales and units
      const returned = dbRo
        .selectFrom('return_items as ri')
        .innerJoin('returns as r', 'r.id', 'ri.return_id')
        .innerJoin('order_items as i', 'i.id', 'ri.order_item_id')
        .innerJoin('orders as o', 'o.id', 'r.order_id')
        .where('r.kind', '=', 'return')
        .where('r.created_at', '>=', start)
        .where('r.created_at', '<', end);
      const [itemBack, offerBack] = await Promise.all([
        returned.select(['i.promotion_id as id', sql<number>`SUM(ri.qty)`.as('units'), sql<number>`SUM(ri.line_cents)`.as('cents')]).where('i.promotion_id', 'is not', null).groupBy('i.promotion_id').execute(),
        returned.select(['o.order_offer_id as id', sql<number>`SUM(ri.qty)`.as('units'), sql<number>`SUM(ri.refund_cents)`.as('cents')]).where('o.order_offer_id', 'is not', null).groupBy('o.order_offer_id').execute(),
      ]);
      const back = (list: typeof itemBack, id: number) => list.find((b) => b.id === id);
      const rows = [
        ...items.map((x) => ({ ...x, units: Number(x.units) - Number(back(itemBack, x.id)?.units ?? 0), sales_cents: Number(x.sales_cents) - Number(back(itemBack, x.id)?.cents ?? 0) })),
        ...offers.map((x) => ({ ...x, units: Number(x.units) - Number(back(offerBack, x.id)?.units ?? 0), sales_cents: Number(x.sales_cents) - Number(back(offerBack, x.id)?.cents ?? 0) })),
      ]
        .map((x) => ({ ...x, orders: Number(x.orders), units: Number(x.units), sales_cents: Number(x.sales_cents), discount_cents: Number(x.discount_cents) }))
        .sort((a, b) => b.sales_cents - a.sales_cents);
      return send(res, r.format, name, rows);
    }
    case 'codes': {
      const rows = await dbRo
        .selectFrom('code_redemptions as cr')
        .innerJoin('promo_codes as pc', 'pc.id', 'cr.code_id')
        .innerJoin('orders as o', 'o.id', 'cr.order_id')
        .select(['pc.source', sql<number>`COUNT(*)`.as('uses'), sql<number>`SUM(o.code_discount_cents)`.as('discount_cents'), sql<number>`SUM(o.total_cents)`.as('sales_cents')])
        .where('cr.voided_at', 'is', null)
        .where('cr.created_at', '>=', start)
        .where('cr.created_at', '<', end)
        .groupBy('pc.source')
        .execute();
      return send(res, r.format, name, rows.map((x) => ({ ...x, uses: Number(x.uses), discount_cents: Number(x.discount_cents), sales_cents: Number(x.sales_cents) })));
    }
    case 'refusals': {
      // Every order placed in the range, by the day it was placed and what became of it. The sales
      // series cannot be used: its "placed" leaves cancelled and refused orders out, so the rates
      // were divided by the wrong number (2 refused of 6 orders showed as 100%).
      const placed = await dbRo
        .selectFrom('orders')
        .select(['placed_at', 'status'])
        .where('placed_at', '>=', start)
        .where('placed_at', '<', end)
        .where('exchange_of_order_id', 'is', null)
        .execute();
      const byDay = new Map<string, { day: string; placed: number; cancelled: number; refused: number }>();
      for (let d = r.from; d < r.to; d = addDays(d, 1)) byDay.set(d, { day: d, placed: 0, cancelled: 0, refused: 0 });
      for (const o of placed) {
        const row = byDay.get(localDay(o.placed_at, r.tz));
        if (!row) continue;
        row.placed++;
        if (o.status === 'cancelled') row.cancelled++;
        if (o.status === 'refused') row.refused++;
      }
      const rows = [...byDay.values()];
      const total = rows.reduce((a, d) => ({ placed: a.placed + d.placed, cancelled: a.cancelled + d.cancelled, refused: a.refused + d.refused }), { placed: 0, cancelled: 0, refused: 0 });
      return send(res, r.format, name, rows, {
        placed: total.placed,
        cancelledRate: total.placed ? total.cancelled / total.placed : 0,
        refusedRate: total.placed ? total.refused / total.placed : 0,
      });
    }
    case 'returning-customers': {
      const days = await salesByDay(r, r.tz);
      return send(res, r.format, name, days.map((d) => ({ day: d.day, new: d.new_customers, returning: d.returning_customers })), { customers: await rangeCustomers(r, r.tz) });
    }
    case 'loyalty': {
      const rows = await dbRo
        .selectFrom('promo_codes')
        .select(['source', sql<number>`COUNT(*)`.as('issued'), sql<number>`SUM(sent_at IS NOT NULL)`.as('sent'), sql<number>`SUM(used_count > 0)`.as('used')])
        .where('source', 'in', ['loyalty', 'campaign'])
        .where('created_at', '>=', start)
        .where('created_at', '<', end)
        .groupBy('source')
        .execute();
      return send(res, r.format, name, rows.map((x) => ({ source: x.source, issued: Number(x.issued), sent: Number(x.sent), used: Number(x.used) })));
    }
  }
});

export { localDay };
